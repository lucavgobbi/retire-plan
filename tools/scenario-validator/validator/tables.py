"""Tax-table loading and year indexation (SPEC §2.2)."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass

_REPO_DATA = os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "packages", "engine", "data"
)


def data_dir() -> str:
    """Directory holding ``tax/ca-2026.json`` and ``benefits/cpp-oas.json``.

    ``VALIDATOR_DATA_DIR`` overrides the repository data (used to try candidate table files in a scratch folder).
    """
    return os.environ.get("VALIDATOR_DATA_DIR") or _REPO_DATA


Bracket = tuple[float, float]  # (threshold, rate)


def load_tables(path: str | None = None, cpp_oas_path: str | None = None) -> dict:
    """Load the tax table JSON (default: ``<data>/tax/ca-2026.json``).

    The year-specific payroll ceilings and rates of ``cpp-oas.json`` (YMPE, YAMPE, EI maximum insurable earnings,
    CPP base, CPP first additional and EI rates) are merged
    under ``payrollCeilings`` (SPEC §6). Explicit-path callers (unit tests) get them only if ``cpp_oas_path`` is given.
    """
    explicit = path is not None
    with open(path or os.path.join(data_dir(), "tax", "ca-2026.json"), encoding="utf-8") as fh:
        tables = json.load(fh)
    cpp_path = cpp_oas_path or (None if explicit else os.path.join(data_dir(), "benefits", "cpp-oas.json"))
    if cpp_path:
        with open(cpp_path, encoding="utf-8") as fh:
            data = json.load(fh)
        tables["payrollCeilings"] = {
            "ympe": {int(k): v for k, v in data["ympe"].items()},
            "yampe": {int(k): v for k, v in data["yampe"].items()},
            "eiMie": {int(k): v for k, v in data["eiMie"].items()},
            # year-specific rates (captain amendment A2): CPP base, CPP first additional, EI employee rate
            "cppBaseRate": {int(k): v for k, v in data["cppBaseRate"].items()},
            "cppFirstAdditionalRate": {int(k): v for k, v in data["cppFirstAdditionalRate"].items()},
            "eiRate": {int(k): v for k, v in data["eiRate"].items()},
        }
    return tables


def ceiling_for_year(by_year: dict[int, float], year: int) -> float:
    """SPEC §6: the published value for ``year``; later years keep the last published one, earlier the first."""
    if year in by_year:
        return by_year[year]
    return by_year[max(by_year)] if year > max(by_year) else by_year[min(by_year)]


@dataclass(frozen=True)
class IndexedTables:
    """Tax parameters already indexed to one calendar year (SPEC §2.2)."""

    calendar_year: int
    years_indexed: int  # n = max(0, calendar_year - table year)
    fed_brackets: tuple[Bracket, ...]
    fed_bpa: float  # maximum basic personal amount
    fed_bpa_min: float  # minimum (reached at the start of the top bracket)
    fed_age_amount: float
    fed_age_threshold: float
    fed_age_reduction_rate: float
    fed_employment_amount: float
    fed_pension_amount: float  # statutory, NOT indexed
    fed_lowest_rate: float
    on_brackets: tuple[Bracket, ...]
    on_bpa: float
    on_surtax: tuple[tuple[float, float], ...]  # (rate, threshold in dollars of basic Ontario tax)
    on_lowest_rate: float
    on_age_amount: float
    on_age_threshold: float
    on_age_reduction_rate: float
    on_pension_amount: float
    on_reduction_amount: float  # Ontario tax reduction, basic amount
    on_lift_max: float  # NOT indexed
    on_lift_employment_rate: float
    on_lift_reduction_rate: float
    on_lift_threshold: float  # individual net-income threshold, NOT indexed
    on_ohp_bands: tuple[tuple[float, float, float, float], ...]  # (over, base, rate, cap), NOT indexed
    oas_clawback_threshold: float
    oas_recovery_rate: float


def _clamp_non_decreasing(brackets: tuple[Bracket, ...]) -> tuple[Bracket, ...]:
    """SPEC §2.2 (D4): after indexation t_i = max(t_i, t_{i-1}), in order; a band that is overtaken collapses to zero width."""
    out: list[Bracket] = []
    for threshold, rate in brackets:
        out.append((max(threshold, out[-1][0]) if out else threshold, rate))
    return tuple(out)


def indexed(tables: dict, calendar_year: int) -> IndexedTables:
    """Index the base-year tables to ``calendar_year`` (SPEC §2.2).

    Federal parameters scale by ``federal.indexationFactor ** n``, Ontario ones by
    ``ontario.indexationFactor ** n``, with ``n = max(0, calendar_year - tables["year"])``.
    Ontario bracket rows with ``indexed: false`` keep their threshold. The federal pension amount, the
    Ontario health premium bands and the LIFT parameters stay at the table values. Rates are never indexed.
    No rounding.
    """
    fed, ont = tables["federal"], tables["ontario"]
    n = max(0, calendar_year - tables["year"])
    ff = fed["indexationFactor"] ** n
    of = ont["indexationFactor"] ** n
    # SPEC-AMBIGUITY: the OAS recovery threshold is a federal parameter; SPEC §2.2 lists it among the federal
    # indexed parameters. Federal factor chosen.
    lift = ont["lift"]
    return IndexedTables(
        calendar_year=calendar_year,
        years_indexed=n,
        fed_brackets=_clamp_non_decreasing(tuple((b["threshold"] * ff, b["rate"]) for b in fed["brackets"])),
        fed_bpa=fed["basicPersonalAmount"] * ff,
        fed_bpa_min=fed["basicPersonalAmountMin"] * ff,
        fed_age_amount=fed["ageCredit"]["amount"] * ff,
        fed_age_threshold=fed["ageCredit"]["reductionThreshold"] * ff,
        fed_age_reduction_rate=fed["ageCredit"]["reductionRate"],
        fed_employment_amount=fed["employmentCreditAmount"] * ff,
        fed_pension_amount=fed["pensionIncomeCredit"]["amount"],
        fed_lowest_rate=fed["brackets"][0]["rate"],
        on_brackets=_clamp_non_decreasing(
            tuple((b["threshold"] if b.get("indexed") is False else b["threshold"] * of, b["rate"]) for b in ont["brackets"])
        ),
        on_bpa=ont["basicPersonalAmount"] * of,
        on_surtax=tuple((s["rate"], s["onTaxOverPctOfTaxable"] * of) for s in ont["surtax"]),
        on_lowest_rate=ont["brackets"][0]["rate"],
        on_age_amount=ont["ageCredit"]["amount"] * of,
        on_age_threshold=ont["ageCredit"]["reductionThreshold"] * of,
        on_age_reduction_rate=ont["ageCredit"]["reductionRate"],
        on_pension_amount=ont["pensionIncomeCredit"]["amount"] * of,
        on_reduction_amount=ont["taxReduction"]["basicAmount"] * of,
        on_lift_max=lift["maxCredit"],
        on_lift_employment_rate=lift["employmentRate"],
        on_lift_reduction_rate=lift["reductionRate"],
        on_lift_threshold=lift["individualThreshold"],
        on_ohp_bands=tuple((b["over"], b["base"], b["rate"], b["cap"]) for b in ont["healthPremium"]["bands"]),
        oas_clawback_threshold=tables["oas"]["clawbackThreshold"] * ff,
        oas_recovery_rate=tables["oas"]["recoveryRate"],
    )
