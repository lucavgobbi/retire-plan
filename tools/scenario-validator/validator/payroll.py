"""Employee payroll deductions: CPP, CPP2, EI (SPEC §6)."""

from __future__ import annotations

from dataclasses import dataclass

from .money import round_cent
from .tables import ceiling_for_year


@dataclass
class PayrollResult:
    cpp_base: float
    cpp_additional: float
    cpp2: float
    ei: float
    total: float  # gross withholding before EI refund
    enhanced_cpp_deduction: float  # cpp_additional + cpp2
    ei_refund: float
    net_cost: float  # total - ei_refund


def compute_payroll(
    earnings: float,
    age: int,
    cpp_on: bool,
    ei_on: bool,
    opt_out_65_69: bool,
    cpp_pension_received: float,
    tables: dict,
    calendar_year: int | None = None,
) -> PayrollResult:
    """SPEC §6: the three ceilings and the CPP base, CPP first additional and EI rates are year-specific; CPP2 rate,
    basic exemption and EI refund limit come from the base table.

    With `calendar_year` and `tables["payrollCeilings"]` present, each uses the published value for that year
    (later years keep the last published, earlier the first).
    """
    p = dict(tables["payroll"])
    if calendar_year is None or "payrollCeilings" not in tables:
        raise ValueError("payroll ceilings and rates come only from cpp-oas.json year maps (SPEC §6): pass calendar_year and load_tables() with cpp-oas")
    if True:
        c = tables["payrollCeilings"]
        p["cppFirstCeiling"] = ceiling_for_year(c["ympe"], calendar_year)
        p["cppSecondCeiling"] = ceiling_for_year(c["yampe"], calendar_year)
        p["eiInsurableCeiling"] = ceiling_for_year(c["eiMie"], calendar_year)
        p["cppBaseRate"] = ceiling_for_year(c["cppBaseRate"], calendar_year)
        p["cppAdditionalRate"] = ceiling_for_year(c["cppFirstAdditionalRate"], calendar_year)
        p["eiRate"] = ceiling_for_year(c["eiRate"], calendar_year)
    earnings = max(0.0, earnings)

    # §6.1 CPP applies at ages 18-69; whole-year opt-out at 65-69 if a positive CPP pension is paid.
    cpp_applies = cpp_on and 18 <= age <= 69
    if cpp_applies and opt_out_65_69 and 65 <= age <= 69 and cpp_pension_received > 0:
        cpp_applies = False

    cpp_base = cpp_additional = cpp2 = 0.0
    if cpp_applies:
        # §6.2 combined base + first additional, rounded, then split.
        band = max(0.0, min(earnings, p["cppFirstCeiling"]) - p["cppBasicExemption"])
        rate_sum = p["cppBaseRate"] + p["cppAdditionalRate"]
        combined = round_cent(band * rate_sum)
        cpp_base = round_cent(combined * p["cppBaseRate"] / rate_sum)
        cpp_additional = round_cent(combined - cpp_base)
        cpp2 = round_cent(
            max(0.0, min(earnings, p["cppSecondCeiling"]) - p["cppFirstCeiling"]) * p["cpp2Rate"]
        )

    # §6.3 EI, fully refunded when annual earnings are at or below the refund threshold (inclusive).
    ei = ei_refund = 0.0
    if ei_on:
        ei = round_cent(min(earnings, p["eiInsurableCeiling"]) * p["eiRate"])
        if earnings <= p["eiRefundEarningsLimit"]:
            ei_refund = ei

    # SPEC-AMBIGUITY: §6.3 does not say whether gross total / net cost are cent-rounded sums;
    # rounded here (only removes float noise, components are already cent values).
    total = round_cent(cpp_base + cpp_additional + cpp2 + ei)
    return PayrollResult(
        cpp_base=cpp_base,
        cpp_additional=cpp_additional,
        cpp2=cpp2,
        ei=ei,
        total=total,
        enhanced_cpp_deduction=round_cent(cpp_additional + cpp2),
        ei_refund=ei_refund,
        net_cost=round_cent(total - ei_refund),
    )
