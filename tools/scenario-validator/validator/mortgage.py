"""Mortgage schedule for one projection year (SPEC §12)."""

from __future__ import annotations

from dataclasses import dataclass

PERIODS_PER_YEAR = {"monthly": 12, "biweekly": 26, "weekly": 52}


def periods_per_year(frequency: str | None) -> int:
    """SPEC §12.1: missing frequency means monthly; biweekly 26; weekly 52."""
    key = "monthly" if frequency is None else frequency
    if key not in PERIODS_PER_YEAR:
        raise ValueError(f"unsupported mortgage payment frequency: {frequency!r}")
    return PERIODS_PER_YEAR[key]


def periodic_rate(annual_rate: float, periods: int) -> float:
    """SPEC §12.1: semi-annual compounding of the quoted nominal rate, i_k = (1 + r/2)^(2/k) - 1."""
    return (1 + annual_rate / 2) ** (2 / periods) - 1


@dataclass
class MortgageYear:
    """Scheduled path for one year (nothing rounded, SPEC §12.1)."""

    opening_balance: float
    payments_due: float  # sum of scheduled payments actually made this year
    interest: float
    end_balance: float  # scheduled end balance, before unpaid add-back / prepayment
    negative_amortization: bool


def mortgage_year(balance: float, annual_rate: float, payment: float, frequency: str | None) -> MortgageYear:
    """SPEC §12.1-12.2.

    Per period: interest = balance * i_k with i_k = (1 + r/2)^(2/k) - 1 (Canadian semi-annual compounding);
    payment = min(payment, balance + interest); balance = max(0, balance + interest - payment).
    Stops when the balance is paid off.
    Summing the per-period payments equals "payments made x payment amount, capped at opening
    balance + scheduled interest in the payoff year".
    """
    n = periods_per_year(frequency)
    i_k = periodic_rate(annual_rate, n)
    bal = balance
    paid = 0.0
    interest_total = 0.0
    for _ in range(n):
        if bal <= 0:
            break
        interest = bal * i_k
        pay = min(payment, bal + interest)
        bal = max(0.0, bal + interest - pay)
        paid += pay
        interest_total += interest
    neg = payment > 0 and bal > balance + 0.005
    return MortgageYear(balance, paid, interest_total, bal, neg)
