"""Accounts: contribution rooms, pro-rata flows, non-registered basis, returns (SPEC §3.7, §8.1-8.2, §11)."""

from __future__ import annotations

import math
from dataclasses import dataclass

from .money import round_cent


def floor_cent(x: float) -> float:
    """Round down to a whole cent (tolerant of binary float noise, e.g. 0.29 * 100 = 28.999999999999996)."""
    return math.floor(x * 100 + 1e-7) / 100


@dataclass
class Account:
    """One plan account with its running balance."""

    id: str
    type: str  # tfsa | rrsp | nonreg | cash
    balance: float
    asset_mix: dict | None = None  # {equity, bond, cash}; None = no market growth (SPEC §1.6)
    interest_rate: float = 0.0  # cash accounts only
    conversion_age: int = 71  # RRSP accounts only: converts to a RRIF at the end of the year the age equals this (SPEC §7.3)


def is_converted(a: Account, age: int) -> bool:
    """SPEC §7.3: an RRSP account is a RRIF in the years with age > rrifConversionAge."""
    return a.type == "rrsp" and age > a.conversion_age


# --------------------------------------------------------------------------- rooms (SPEC §8.1-8.2)


def tfsa_start_room(current_age: int, tables: dict) -> float:
    """SPEC §8.1: zero under the room-start age, otherwise the bundled cumulative room."""
    t = tables["tfsa"]
    return 0.0 if current_age < t["roomStartAge"] else float(t["cumulativeRoomAsOf2026"])


def tfsa_next_room(room: float, contributions: float, withdrawals: float, age: int, tables: dict) -> float:
    """SPEC §8.1: max(0, room - contributions + withdrawals + next year's limit if eligible at age+1)."""
    t = tables["tfsa"]
    limit = t["annualLimit"] if age + 1 >= t["roomStartAge"] else 0.0
    return max(0.0, room - contributions + withdrawals + limit)


def rrsp_new_room(earned_income: float, age: int, tables: dict) -> float:
    """SPEC §8.2: min(18% of earned income, annual limit) while age <= 71, else 0."""
    if age > 71:
        return 0.0
    r = tables["rrsp"]
    return min(r["incomeRate"] * max(0.0, earned_income), r["annualLimit"])


def rrsp_next_room(prev_room: float, deposits: float, earned_base: float, age: int, tables: dict) -> float:
    """SPEC §8.2: L_{t+1} = max(0, L_t - all deposits) + new room earned this year (gross employment + employer benefits)."""
    return max(0.0, prev_room - deposits + rrsp_new_room(earned_base, age, tables))


# --------------------------------------------------------------------------- pro-rata flows (SPEC §3.7)


def of_type(accounts: list[Account], kind: str) -> list[Account]:
    return [a for a in accounts if a.type == kind]


def eligible_rrsp(accounts: list[Account], age: int) -> list[Account]:
    """RRSP accounts that still accept deposits this year (age <= rrifConversionAge)."""
    return [a for a in accounts if a.type == "rrsp" and not is_converted(a, age)]


def type_balance(accounts: list[Account], kind: str) -> float:
    return sum(a.balance for a in accounts if a.type == kind)


def deposit_pro_rata(accounts: list[Account], kind: str, amount: float, age: int | None = None) -> None:
    """Deposit across accounts of `kind` in proportion to balances before the flow.

    If every such account is empty the first one receives it (SPEC §3.7). No-op if none exist.
    For RRSP deposits pass `age`: converted accounts (RRIFs) take no deposits (SPEC §7.3).
    """
    group = eligible_rrsp(accounts, age) if kind == "rrsp" and age is not None else of_type(accounts, kind)
    if not group or amount == 0:
        return
    total = sum(a.balance for a in group)
    if total <= 0:
        group[0].balance += amount
        return
    shares = [amount * a.balance / total for a in group]
    for a, s in zip(group, shares):
        a.balance += s


def withdraw_pro_rata(accounts: list[Account], kind: str, amount: float) -> None:
    """Withdraw across accounts of `kind` in proportion to balances before the flow (never below zero)."""
    group = of_type(accounts, kind)
    total = sum(a.balance for a in group)
    if not group or amount <= 0 or total <= 0:
        return
    amount = min(amount, total)
    shares = [amount * a.balance / total for a in group]
    for a, s in zip(group, shares):
        a.balance = max(0.0, a.balance - s)
    if amount >= total:
        for a in group:
            a.balance = 0.0


def withdraw_rrsp(accounts: list[Account], minimums: dict[str, float], discretionary: float) -> None:
    """SPEC §9.2: each converted account pays its own minimum; a discretionary draw is pro rata over ALL RRSP
    accounts by the balance remaining after the minimums."""
    group = of_type(accounts, "rrsp")
    for a in group:
        a.balance = max(0.0, a.balance - minimums.get(a.id, 0.0))
    withdraw_pro_rata(accounts, "rrsp", discretionary)


def rrif_share(accounts: list[Account], minimums: dict[str, float]) -> float:
    """Fraction of a discretionary RRSP draw that comes out of converted accounts (SPEC §7.3): their share of the
    total balance remaining after the minimums. D11: the share is 0 when that total is below $1.00 (including zero);
    a dust balance is treated as no balance."""
    group = of_type(accounts, "rrsp")
    after = {a.id: max(0.0, a.balance - minimums.get(a.id, 0.0)) for a in group}
    total = sum(after.values())
    if total < 1.0:
        return 0.0
    return sum(v for k, v in after.items() if k in minimums) / total


# --------------------------------------------------------------------------- non-registered basis (SPEC §11.1)


def nonreg_withdraw(market: float, acb: float, gross: float) -> tuple[float, float]:
    """Realize a pro-rata gain on a gross non-registered draw.

    Returns (realized gain or loss, ACB after). Basis consumed = gross * acb / market; a full
    liquidation consumes all basis (SPEC §9.3).
    """
    if market <= 0 or gross <= 0:
        return 0.0, acb
    if gross >= market:
        return market - acb, 0.0
    consumed = gross * acb / market
    return gross - consumed, acb - consumed


def nonreg_grow_acb(acb: float, market_after: float) -> float:
    """SPEC §11.1: annual growth does not change ACB; if the aggregate market value is zero, ACB becomes zero."""
    return 0.0 if market_after <= 0 else acb


# --------------------------------------------------------------------------- returns and interest (SPEC §11.2, §3.1)


def weighted_return(mix: dict, equity: float, bond: float, cash: float) -> float:
    return mix.get("equity", 0.0) * equity + mix.get("bond", 0.0) * bond + mix.get("cash", 0.0) * cash


def grow_account(acct: Account, equity: float, bond: float, cash: float) -> None:
    """SPEC §11.2: round_cent(max(0, balance*(1+r))); accounts without a mix, and cash accounts, do not grow."""
    if acct.type == "cash" or acct.asset_mix is None:
        return
    r = weighted_return(acct.asset_mix, equity, bond, cash)
    acct.balance = round_cent(max(0.0, acct.balance * (1 + r)))


def credit_cash_interest(accounts: list[Account]) -> float:
    """SPEC §3.1: per-account round_cent(opening * rate), new balance rounded; returns cent-rounded sum."""
    total = 0.0
    for a in accounts:
        if a.type != "cash":
            continue
        interest = round_cent(a.balance * a.interest_rate)
        a.balance = round_cent(a.balance + interest)
        total += interest
    return round_cent(total)
