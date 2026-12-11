"""Deficit funding: withdrawal order and tax gross-up by integer-cent bisection (SPEC §9)."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Callable

from .accounts import nonreg_withdraw

EPS = 1e-9
TaxFn = Callable[[float, float], float]  # (rrsp_withdrawals_total, net_capital_gains_total) -> total tax


def smallest_gross_draw(available: float, need: float, net_after_tax: Callable[[float], float]) -> float:
    """SPEC §9.3: smallest whole-cent gross draw with net_after_tax(draw) >= need.

    `net_after_tax(g)` = g minus the incremental tax caused by drawing g; it must be nondecreasing.
    If even the whole available balance cannot cover the need, the whole balance is returned.
    """
    if need <= 0 or available <= 0:
        return 0.0
    hi = math.floor(available * 100 + 1e-7)
    if hi <= 0 or net_after_tax(hi / 100) < need - EPS:
        # the whole-cent maximum is not enough: take the full balance (it may carry fractional cents)
        return available
    lo = 0  # invariant: net(lo) < need (a zero draw yields 0 < need) and net(hi) >= need
    while hi - lo > 1:
        mid = (lo + hi) // 2
        if net_after_tax(mid / 100) >= need - EPS:
            hi = mid
        else:
            lo = mid
    return hi / 100


@dataclass
class DeficitResult:
    cash: float = 0.0
    tfsa: float = 0.0
    rrsp: float = 0.0  # additional RRSP draws only (excludes mandatory / proactive amounts)
    nonreg: float = 0.0
    gains: float = 0.0  # net realized gain from non-registered draws (may be negative)
    acb_after: float = 0.0
    residual: float = 0.0  # unfunded need


def fund_deficit(
    need: float,
    order: list[str],
    available: dict[str, float],
    nonreg_acb: float,
    tax_fn: TaxFn,
    rrsp_withdrawn: float,
    gains: float,
) -> DeficitResult:
    """SPEC §9.1-9.3: walk `order` (types: cash, tfsa, rrsp, nonreg) until `need` is covered.

    `available` maps each type to its remaining balance. `rrsp_withdrawn` / `gains` are the running
    year's RRSP gross draws (mandatory + proactive) and net realized gains; each RRSP / non-registered
    draw is priced for its own incremental tax against that running position.
    """
    res = DeficitResult(acb_after=nonreg_acb)
    remaining = need
    w, g = rrsp_withdrawn, gains
    for kind in order:
        if remaining <= EPS:
            break
        bal = available.get(kind, 0.0)
        if bal <= 0:
            continue
        if kind in ("cash", "tfsa"):
            # SPEC §9.1: smallest whole-cent amount covering the remaining need, capped at the balance
            draw = min(bal, math.ceil(remaining * 100 - 1e-7) / 100)
            setattr(res, kind, getattr(res, kind) + draw)
            remaining -= draw
        elif kind == "rrsp":
            before = tax_fn(w, g)
            draw = smallest_gross_draw(bal, remaining, lambda x: x - (tax_fn(w + x, g) - before))
            remaining -= draw - (tax_fn(w + draw, g) - before)
            res.rrsp += draw
            w += draw
        elif kind == "nonreg":
            before = tax_fn(w, g)
            acb = res.acb_after

            def net(x: float, acb=acb, g=g, before=before, bal=bal) -> float:
                gain, _ = nonreg_withdraw(bal, acb, x)
                return x - (tax_fn(w, g + gain) - before)

            draw = smallest_gross_draw(bal, remaining, net)
            gain, acb_after = nonreg_withdraw(bal, acb, draw)
            remaining -= net(draw)
            res.nonreg += draw
            res.gains += gain
            res.acb_after = acb_after
            g += gain
    res.residual = max(0.0, remaining)
    return res
