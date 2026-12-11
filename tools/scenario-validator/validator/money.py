"""Rounding helpers (SPEC §3: ``round_cent`` = JS ``Math.round(x*100)/100``)."""

import math


def js_round(v: float) -> float:
    """ECMAScript ``Math.round``: nearest integer, ties toward +infinity.

    Implemented as floor(v) plus a tie/upper-half test on the exact remainder, which (unlike the
    textbook ``floor(v + 0.5)``) is also correct for 0.49999999999999994 and values >= 2**52,
    exactly as V8 behaves.
    """
    if not math.isfinite(v):
        return v
    r = math.floor(v)
    if v - r >= 0.5:
        r += 1
    return float(r)


def round_cent(x: float) -> float:
    """Round to cents, half-up, exactly like JS ``Math.round(x * 100) / 100`` (SPEC §3)."""
    return js_round(x * 100) / 100


def round_6dp(x: float) -> float:
    """Round to six decimals like JS ``Math.round(x * 1e6) / 1e6`` (marginal rate, SPEC §5.7)."""
    return js_round(x * 1_000_000) / 1_000_000
