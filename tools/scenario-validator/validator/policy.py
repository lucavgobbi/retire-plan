"""Employment RRSP deposits (SPEC §8.3) and the ordered savings policy (SPEC §8.4-8.6)."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Callable

from .accounts import floor_cent
from .money import round_cent

# ----------------------------------------------------------------------- employment deposits (§8.3)

# SPEC Appendix A: personal modes are `fixed` / `salary-percent`; company modes add `match`. Exact match only.
PERSONAL_MODES = {"fixed": "fixed", "salary-percent": "percent"}
COMPANY_MODES = {**PERSONAL_MODES, "match": "match"}


def contribution_mode(mode, part: str = "company") -> str:
    """Return 'fixed' | 'percent' | 'match' for a stored mode (ValueError unless canonical, SPEC Appendix A)."""
    allowed = PERSONAL_MODES if part == "personal" else COMPANY_MODES
    if not isinstance(mode, str) or mode not in allowed:
        raise ValueError(f"unsupported employmentContribution.{part}.mode: {mode!r}")
    return allowed[mode]


@dataclass
class Job:
    """An active employment stream for this year."""

    id: str
    base: float  # raised base salary (excludes bonus)
    gross: float  # base + bonus
    contribution: dict | None = None  # employmentContribution
    destination_ok: bool = False  # valid RRSP destination, no recovery marker


@dataclass
class JobDeposit:
    job_id: str
    account_id: str | None = None
    personal: float = 0.0
    company: float = 0.0  # fixed / salary-percentage company dollars that landed
    match: float = 0.0
    blocked_company: float = 0.0


def _requested(spec: dict | None, base: float, part: str) -> tuple[str, float]:
    """(mode, requested dollars or rate) for a personal/company spec."""
    if not spec:
        return "fixed", 0.0
    mode = contribution_mode(spec.get("mode"), part)
    value = float(spec.get("value", 0.0) or 0.0)
    if mode == "fixed":
        return mode, round_cent(value)
    if mode == "percent":
        return mode, round_cent(value * base)
    return mode, value  # match rate


def plan_employment_deposits(
    jobs: list[Job],
    room: float,
    affordable: Callable[[float, float], bool],
) -> tuple[list[JobDeposit], list[str]]:
    """SPEC §8.3. Company fixed/percent dollars take shared room first (stream order); then personal
    deposits, with their company match, use what is left (stream order).

    A personal deposit is limited by the requested amount, that job's gross pay, remaining room
    (personal + match) and `affordable(personal_total, company_total)` (household net wages test,
    searched by integer cents). Returns (deposits in job order, warnings).
    """
    warnings: list[str] = []
    out: dict[str, JobDeposit] = {}
    room_left = room
    live: list[Job] = []
    for j in jobs:
        dep = JobDeposit(j.id)
        out[j.id] = dep
        if not j.contribution:
            continue
        if not j.destination_ok:
            warnings.append(f"employment contribution on {j.id} blocked: missing/ambiguous RRSP destination or recovery marker")
            continue
        dep.account_id = j.contribution.get("accountId")
        live.append(j)

    # Pass 1: company fixed / salary-percentage dollars
    for j in live:
        mode, amt = _requested(j.contribution.get("company"), j.base, "company")
        if mode == "match":
            continue
        landed = max(0.0, floor_cent(min(amt, room_left)))
        out[j.id].company = landed
        out[j.id].blocked_company = round_cent(amt - landed)
        room_left = round_cent(room_left - landed)
        if landed < amt:
            warnings.append(f"company RRSP contribution on {j.id} partly blocked by room")

    # Pass 2: personal deposits and matches
    personal_total = 0.0
    company_total = sum(d.company for d in out.values())
    for j in live:
        _, want = _requested(j.contribution.get("personal"), j.base, "personal")
        cmode, rate = _requested(j.contribution.get("company"), j.base, "company")
        m = rate if cmode == "match" else 0.0
        cap = min(want, j.gross, room_left / (1 + m) if room_left > 0 else 0.0)
        p_c = math.floor(max(0.0, cap) * 100 + 1e-7)

        def match_for(p: float) -> float:
            return round_cent(m * p)

        while p_c > 0 and p_c / 100 + match_for(p_c / 100) > room_left + 1e-9:
            p_c -= 1

        def ok(c: int) -> bool:
            p = c / 100
            return affordable(personal_total + p, company_total + match_for(p))

        if p_c > 0 and not ok(p_c):
            lo, hi = 0, p_c  # ok(lo) assumed, not ok(hi)
            while hi - lo > 1:
                mid = (lo + hi) // 2
                if ok(mid):
                    lo = mid
                else:
                    hi = mid
            p_c = lo
        p = p_c / 100
        out[j.id].personal = p
        out[j.id].match = match_for(p)
        personal_total += p
        company_total += out[j.id].match
        room_left = round_cent(room_left - p - out[j.id].match)
    return [out[j.id] for j in jobs], warnings


# ----------------------------------------------------------------------- savings policy (§8.4-8.6)

# SPEC Appendix A: exact target literals.
STEP_TARGETS = {
    "tfsa": "tfsa",
    "rrsp": "rrsp",
    "nonreg": "nonreg",
    "cash": "cash",
    "mortgage-prepay": "prepay",
    "rrsp-match": "match",
}


def step_kind(step: dict) -> str:
    target = step.get("target")
    if not isinstance(target, str) or target not in STEP_TARGETS:
        raise ValueError(f"unsupported savings policy target: {target!r}")
    return STEP_TARGETS[target]


@dataclass
class PolicyContext:
    age: int
    surplus: float  # after-tax surplus in cents
    proactive_draw: float  # planned proactive RRSP draw this year (inside the surplus)
    tfsa_room: float
    rrsp_room: float  # remaining shared room after employment deposits
    debt_remaining: float  # mortgage after scheduled payments, before prepayment
    has_tfsa: bool
    has_rrsp: bool
    has_nonreg: bool
    has_named_cash: bool
    has_wages: bool  # gross employment > 0
    company_booked: bool  # an employment setup books a company deposit this year


@dataclass
class PolicyResult:
    tfsa: float = 0.0
    rrsp: float = 0.0  # personal policy deposits
    rrsp_employer: float = 0.0  # legacy match step employer dollars
    nonreg: float = 0.0
    cash_named: float = 0.0
    idle_cash: float = 0.0  # added to the floating pool (any source)
    cash_contrib: float = 0.0  # amounts taken by explicit cash steps only (the contributions.cash figure)
    prepay: float = 0.0
    warnings: list[str] = field(default_factory=list)


def run_savings_policy(steps: list[dict], ctx: PolicyContext) -> PolicyResult:
    """SPEC §8.4-8.5: walk steps by ascending priority, consuming only the after-tax surplus."""
    res = PolicyResult()
    budget = round_cent(ctx.surplus)
    spent = 0.0
    tfsa_room, rrsp_room, debt = ctx.tfsa_room, ctx.rrsp_room, ctx.debt_remaining
    ordered = sorted(enumerate(steps), key=lambda p: (p[1].get("priority", 0), p[0]))
    terminal = False

    for _, step in ordered:
        if budget <= 0:
            break
        until = step.get("untilAge")
        if until is not None and ctx.age > until:
            continue
        kind = step_kind(step)
        cap = step.get("perYearCap")
        cap = math.inf if cap is None else float(cap)

        if kind == "tfsa":
            if not ctx.has_tfsa:
                continue
            amt = floor_cent(min(budget, cap, tfsa_room))
            res.tfsa += amt
            tfsa_room -= amt
        elif kind == "rrsp":
            if not ctx.has_rrsp or ctx.proactive_draw > 0:  # circular-redeposit guard (docs/assumptions.md)
                continue
            amt = floor_cent(min(budget, cap, rrsp_room))
            res.rrsp += amt
            rrsp_room -= amt
        elif kind == "match":
            if not ctx.has_rrsp:
                continue
            # SPEC-AMBIGUITY: Appendix A names `matchRate` but not its default when absent; 1.0 assumed.
            # Employer dollars of this legacy step are a taxable, pensionable, insurable benefit with an equal deduction
            # (SPEC §5.1, §6); the caller re-prices payroll and tax with them each pass (SPEC §8.4). The personal part
            # is deducted too.
            rate = float(step.get("matchRate", 1.0)) if (ctx.has_wages and not ctx.company_booked) else 0.0
            limit = min(budget, max(0.0, round_cent(ctx.surplus - ctx.proactive_draw - spent)))
            p_c = math.floor(max(0.0, min(limit, cap, rrsp_room / (1 + rate))) * 100 + 1e-7)
            while p_c > 0 and p_c / 100 + round_cent(rate * p_c / 100) > rrsp_room + 1e-9:
                p_c -= 1
            amt = p_c / 100
            emp = round_cent(rate * amt)
            res.rrsp += amt
            res.rrsp_employer += emp
            rrsp_room -= amt + emp
        elif kind == "nonreg":
            if not ctx.has_nonreg:  # SPEC-AMBIGUITY: explicit nonreg step with no nonreg account is skipped
                continue
            amt = round_cent(min(budget, cap))
            res.nonreg += amt
        elif kind == "cash":
            amt = round_cent(min(budget, cap))
            res.cash_contrib += amt
            if ctx.has_named_cash:
                res.cash_named += amt
            else:
                res.idle_cash += amt
        elif kind == "prepay":
            if debt <= 0:
                continue  # skipped prepayment with no debt is not terminal
            amt = round_cent(min(budget, cap, debt))
            res.prepay += amt
            debt -= amt
            terminal = True
        else:  # pragma: no cover
            continue
        budget = round_cent(budget - amt)
        spent += amt
        if terminal:
            break

    if budget > 0:  # leftover: sweep (SPEC §8.5), or keep as idle cash after a terminal prepayment
        if terminal or not ctx.has_nonreg:
            res.idle_cash += budget
        else:
            res.nonreg += budget
    return res
