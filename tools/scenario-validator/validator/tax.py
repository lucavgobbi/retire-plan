"""Taxable income and income tax (SPEC §5)."""

from __future__ import annotations

import math
from dataclasses import dataclass, replace

from .money import round_6dp
from .tables import Bracket, IndexedTables


@dataclass
class TaxInputs:
    """Inputs for one year's tax (SPEC §5.1). All dollar fields are unrounded floats."""

    employment: float  # E: gross employment incl. bonuses and taxable employer RRSP benefits
    other_income: float  # O: CPP + OAS + other plan income + cash interest
    rrsp_withdrawals: float  # W: gross RRSP/RRIF withdrawals
    net_capital_gains: float  # G: net realized gains (may be negative)
    rrsp_deductions: float  # D: every landed deductible RRSP deposit (SPEC §5.1)
    enhanced_cpp: float  # C: first additional CPP + CPP2
    oas_received: float
    base_cpp_credit: float  # base CPP eligible for the credit
    ei_credit: float  # EI net of refund
    pension_eligible: float  # P: RRIF withdrawals from converted accounts at 65+, else 0 (SPEC §5.1)
    age: int


@dataclass
class TaxResult:
    taxable_income: float
    federal: float
    provincial: float
    surtax: float
    oas_clawback: float
    total: float
    on_tax_reduction: float = 0.0
    on_lift: float = 0.0
    on_health_premium: float = 0.0
    fed_bpa: float = 0.0  # basic personal amount actually used (after the phase-down)


def taxable_income(i: TaxInputs) -> float:
    """SPEC §5.1: TI = E + O + W + 0.5*max(0,G) - D - C.

    # SPEC-AMBIGUITY: SPEC does not say whether reported TI is floored at zero; not floored here
    # (compute_tax treats TI <= 0 as zero gross tax).
    """
    return (
        i.employment
        + i.other_income
        + i.rrsp_withdrawals
        + 0.5 * max(0.0, i.net_capital_gains)
        - i.rrsp_deductions
        - i.enhanced_cpp
    )


def progressive_tax(ti: float, brackets: tuple[Bracket, ...]) -> float:
    """SPEC §5.2: sum (next - current threshold) * rate over crossed bands, plus the partial band."""
    if ti <= 0:
        return 0.0
    tax = 0.0
    for idx, (threshold, rate) in enumerate(brackets):
        if ti <= threshold:
            break
        upper = brackets[idx + 1][0] if idx + 1 < len(brackets) else math.inf
        tax += (min(ti, upper) - threshold) * rate
    return tax


def federal_bpa(ti: float, t: IndexedTables) -> float:
    """SPEC §5.3: BPA phased down linearly between the start of the 29% and the 33% brackets (no rounding)."""
    start, end = t.fed_brackets[3][0], t.fed_brackets[4][0]
    frac = min(1.0, max(0.0, (ti - start) / (end - start)))
    return t.fed_bpa - (t.fed_bpa - t.fed_bpa_min) * frac


def ontario_health_premium(ti: float, t: IndexedTables) -> float:
    """SPEC §5.4.5: the band with the greatest `over` strictly below TI; min(cap, base + rate * (TI - over))."""
    if ti <= 0:
        return 0.0
    band = None
    for b in t.on_ohp_bands:
        if b[0] < ti:
            band = b
    if band is None:
        return 0.0
    over, base, rate, cap = band
    return min(cap, base + rate * (ti - over))


def compute_tax(i: TaxInputs, t: IndexedTables) -> TaxResult:
    """SPEC §5.2-5.5: federal, Ontario (basic tax, surtax, reduction, LIFT, health premium), OAS recovery tax."""
    ti = taxable_income(i)
    pension = max(0.0, i.pension_eligible)

    # §5.3 federal
    bpa = federal_bpa(ti, t)
    age_amount = 0.0
    if i.age >= 65:
        age_amount = max(
            0.0, t.fed_age_amount - t.fed_age_reduction_rate * max(0.0, ti - t.fed_age_threshold)
        )
    credit_base = (
        bpa
        + min(i.employment, t.fed_employment_amount)
        + age_amount
        + min(t.fed_pension_amount, pension)
        + i.base_cpp_credit
        + i.ei_credit
    )
    federal = max(0.0, progressive_tax(ti, t.fed_brackets) - max(0.0, credit_base) * t.fed_lowest_rate)

    # §5.4 Ontario, in order
    on_age = 0.0
    if i.age >= 65:
        on_age = max(0.0, t.on_age_amount - t.on_age_reduction_rate * max(0.0, ti - t.on_age_threshold))
    on_credit_base = t.on_bpa + i.base_cpp_credit + i.ei_credit + on_age + min(t.on_pension_amount, pension)
    provincial = max(0.0, progressive_tax(ti, t.on_brackets) - t.on_lowest_rate * on_credit_base)
    surtax = sum(rate * max(0.0, provincial - threshold) for rate, threshold in t.on_surtax)
    incl_surtax = provincial + surtax
    reduction = min(incl_surtax, max(0.0, 2 * t.on_reduction_amount - incl_surtax))
    lift = min(
        max(
            0.0,
            min(t.on_lift_max, t.on_lift_employment_rate * i.employment)
            - t.on_lift_reduction_rate * max(0.0, ti - t.on_lift_threshold),
        ),
        max(0.0, incl_surtax - reduction),
    )
    ohp = ontario_health_premium(ti, t)

    # §5.5 OAS recovery tax
    clawback = 0.0
    if i.age >= 65:
        clawback = min(i.oas_received, t.oas_recovery_rate * max(0.0, ti - t.oas_clawback_threshold))

    return TaxResult(
        taxable_income=ti,
        federal=federal,
        provincial=provincial,
        surtax=surtax,
        oas_clawback=clawback,
        total=federal + provincial + surtax - reduction - lift + ohp + clawback,
        on_tax_reduction=reduction,
        on_lift=lift,
        on_health_premium=ohp,
        fed_bpa=bpa,
    )


def marginal_rate(i: TaxInputs, t: IndexedTables, converted_share: float = 0.0) -> float:
    """SPEC §5.7: (tax with $100 extra RRSP withdrawal - tax) / 100, rounded to 6 dp.

    D2 (SPEC §5.7): at age >= 65 the extra $100 raises P by 100 x converted_share, with P capped at the total draw.
    """
    base = compute_tax(i, t).total
    extra_p = 100.0 * converted_share if i.age >= 65 else 0.0
    new_w = i.rrsp_withdrawals + 100.0
    bumped = replace(i, rrsp_withdrawals=new_w, pension_eligible=i.pension_eligible + extra_p)
    return round_6dp((compute_tax(bumped, t).total - base) / 100.0)
