"""Year result subset and summary (SPEC §13)."""

from __future__ import annotations

from dataclasses import dataclass, field

from .money import round_cent

TYPES = ("tfsa", "rrsp", "nonreg", "cash")


@dataclass
class YearResult:
    """The compared subset of the engine's YearResult. Money values are already cent-rounded."""

    age: int
    employment: float = 0.0
    cpp: float = 0.0
    oas: float = 0.0
    gis: float = 0.0
    other: float = 0.0
    tax_refund: float = 0.0
    payroll_total: float = 0.0
    taxable_income: float = 0.0
    federal: float = 0.0
    provincial: float = 0.0
    surtax: float = 0.0
    oas_clawback: float = 0.0
    on_health_premium: float = 0.0
    on_tax_reduction: float = 0.0
    on_lift: float = 0.0
    mortgage_payoff: float = 0.0
    tax_total: float = 0.0
    marginal_rate: float = 0.0
    withdrawals: dict = field(default_factory=lambda: dict.fromkeys(TYPES, 0.0))
    contributions: dict = field(default_factory=lambda: dict.fromkeys(TYPES, 0.0))
    rrif_minimum: float = 0.0
    expenses: float = 0.0
    shortfall: float = 0.0
    balances: dict = field(default_factory=dict)  # tfsa, rrsp, nonreg, cash, home, debt, otherAssets
    net_worth: float = 0.0
    tfsa_room: float = 0.0
    rrsp_room: float = 0.0


def year_subset(y: YearResult) -> dict:
    """Engine-named dict with exactly the compared keys (SPEC §13); optional fields are 0, never absent."""
    r = round_cent
    return {
        "age": y.age,
        "income": {
            "employment": r(y.employment),
            "cpp": r(y.cpp),
            "oas": r(y.oas),
            "gis": r(y.gis),
            "other": r(y.other),
        },
        "taxRefund": r(y.tax_refund),
        "cashflow": {"mortgagePayoffFromSale": r(y.mortgage_payoff)},
        "payroll": {"total": r(y.payroll_total)},
        "taxableIncome": r(y.taxable_income),
        "tax": {
            "federal": r(y.federal),
            "provincial": r(y.provincial),
            "surtax": r(y.surtax),
            "ontarioHealthPremium": r(y.on_health_premium),
            "ontarioTaxReduction": r(y.on_tax_reduction),
            "ontarioLift": r(y.on_lift),
            "oasClawback": r(y.oas_clawback),
            "total": r(y.tax_total),
            "marginalRate": y.marginal_rate,
        },
        "withdrawals": {k: r(y.withdrawals.get(k, 0.0)) for k in TYPES},
        "contributions": {k: r(y.contributions.get(k, 0.0)) for k in TYPES},
        "rrifMinimumWithdrawal": r(y.rrif_minimum),
        "expenses": r(y.expenses),
        "shortfall": r(y.shortfall),
        "balances": {
            k: r(y.balances.get(k, 0.0)) for k in ("tfsa", "rrsp", "nonreg", "cash", "home", "debt", "otherAssets")
        },
        "netWorth": r(y.net_worth),
        "tfsaRoom": r(y.tfsa_room),
        "rrspRoom": r(y.rrsp_room),
    }


def summarize(years: list[YearResult], retirement_age: int, warnings: list[str]) -> dict:
    """SPEC §9.5 / §13.7: success, failureAge (absent if none), finalNetWorth (+ worstShortfallAge, warnings)."""
    final = round_cent(years[-1].net_worth) if years else 0.0
    failure = next((y.age for y in years if y.shortfall > 0), None)
    post_ret_short = any(y.shortfall > 0 and y.age >= retirement_age for y in years)
    summary: dict = {"success": final >= 0 and not post_ret_short, "finalNetWorth": final}
    if failure is not None:
        summary["failureAge"] = failure
    worst = 0.0
    worst_age = None
    for y in years:
        if y.shortfall > worst:
            worst, worst_age = y.shortfall, y.age
    if worst_age is not None:
        summary["worstShortfallAge"] = worst_age
    summary["warnings"] = list(warnings)
    return summary
