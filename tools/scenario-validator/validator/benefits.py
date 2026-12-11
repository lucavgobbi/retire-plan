"""OAS 75+ uplift, GIS and RRIF minimum (SPEC §4.1, §7)."""

from __future__ import annotations

from .money import round_cent


def oas_for_age(age: int, grown_amount: float, tables: dict) -> float:
    """SPEC §4.1: an OAS stream's grown amount is raised by `oas.age75Uplift` (10%) and rounded to cents at 75+.

    The entered amount is taken to be the 65-74 rate. Official: 838.75 / 762.50 = 1.10 (ESDC OAS payments page).
    """
    if age >= 75:
        return round_cent(grown_amount * (1 + tables["oas"]["age75Uplift"]))
    return grown_amount


def gis(proxy_income: float, tables: dict) -> float:
    """SPEC §7.2: base supplement + top-up (annual dollars). Gating is the caller's job.

    base   = max(0, (annualMaxSingle - topUp.annualMax) - taperRate * I)
    top-up = max(0, topUp.annualMax - topUp.reductionRate * max(0, I - topUp.incomeExemption))
    """
    g = tables["gis"]
    top = g["topUp"]
    income = max(0.0, proxy_income)
    base = max(0.0, (g["annualMaxSingle"] - top["annualMax"]) - g["taperRate"] * income)
    top_up = max(0.0, top["annualMax"] - top["reductionRate"] * max(0.0, income - top["incomeExemption"]))
    return base + top_up


def counted_employment(employment: float, payroll_net_cost: float, tables: dict) -> float:
    """SPEC §7.2 employment exemption: nothing up to $5,000, half of $5,000-$15,000, full above less $10,000.

    OAS Act s.2 "income" para (b.1): deduct min(5,000, E) plus min(5,000, 1/2 * max(0, E - 5,000)).
    """
    g = tables["gis"]
    base = g["exclusionEmployment"]
    band = (g["exclusionEmploymentBandEnd"] - base) * g["exclusionEmploymentBandRate"]
    en = max(0.0, employment - payroll_net_cost)
    over = max(0.0, en - base)
    return over - min(band, g["exclusionEmploymentBandRate"] * over)


def gis_income_proxy(
    *,
    cpp: float,
    prev_rrsp_withdrawals: float,
    other_income: float,
    prev_taxable_gains: float,
    prev_cash_interest: float,
    employment: float,
    payroll_net_cost: float,
    tables: dict,
    prev_tfsa_withdrawals: float = 0.0,  # accepted but ignored (SPEC §7.2)
) -> float:
    """SPEC §7.2 GIS income proxy.

    This year's CPP + prior year's RRSP/RRIF withdrawals + this year's other plan taxable income
    + prior year's *taxable* capital gains + prior year's cash interest + counted employment.
    """
    return (
        cpp
        + prev_rrsp_withdrawals
        + other_income
        + prev_taxable_gains
        + prev_cash_interest
        + counted_employment(employment, payroll_net_cost, tables)
    )


def rrif_factor(age_at_jan1: int, tables: dict) -> float:
    """SPEC §7.3: 1/(90 - age) up to 70, the table factor for 71-94, and the age-95 factor from 95 on.

    Official: IC78-18R7 para 14 and the CRA prescribed-factor chart.
    """
    rr = tables["rrif"]
    if age_at_jan1 <= 70:
        return 1.0 / (rr["preAge71Base"] - age_at_jan1)
    by_age = {f["age"]: f["factor"] for f in rr["minimumFactors"]}
    return by_age[min(age_at_jan1, max(by_age))]


def rrif_minimum(opening_balance: float, age_at_jan1: int, tables: dict) -> float:
    """SPEC §7.3: min(opening, opening * factor) for ONE converted account (unrounded)."""
    if opening_balance <= 0:
        return 0.0
    return min(opening_balance, opening_balance * rrif_factor(age_at_jan1, tables))
