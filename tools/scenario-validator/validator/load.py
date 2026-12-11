"""Workspace export loader: migrations, scenario resolution and plan validation (SPEC §1)."""

from __future__ import annotations

import copy
import json
import math
import os
from dataclasses import dataclass, field

from .policy import contribution_mode, step_kind

SCHEMA_VERSION = 3
MAX_END_AGE = 120
ACCOUNT_TYPES = ("tfsa", "rrsp", "nonreg", "cash")
INCOME_KINDS = ("employment", "cpp", "oas", "other", "tax-refund")
ASSET_KINDS = ("primary-home", "other")
DEBT_KINDS = ("mortgage",)
PAYMENT_FREQUENCIES = ("monthly", "biweekly", "weekly")
SIM_MODES = ("deterministic", "montecarlo", "historical")
STRATEGIES = ("manual", "tax-minimizing")
DEFAULT_ORDER = ["tfsa", "nonreg", "rrsp"]  # SPEC §1.4: TFSA -> non-registered -> RRSP
DEFAULT_RETURNS = {"equity": 0.05, "bond": 0.02, "cash": 0.0}


@dataclass
class Payroll:
    cpp: bool = False
    ei: bool = False
    cpp_opt_out_65_69: bool = False


@dataclass
class Scenario:
    """A fully resolved deterministic scenario (SPEC §1.4)."""

    id: str
    name: str
    retirement_age: int = 65
    returns: dict = field(default_factory=lambda: dict(DEFAULT_RETURNS))
    withdrawal_order: list = field(default_factory=lambda: list(DEFAULT_ORDER))
    cpp: bool = True
    oas: bool = True
    gis: bool = True
    strategy: str = "manual"
    payroll: Payroll | None = None  # None = both payroll programs off


# SPEC Appendix A field lists. Objects are closed: an unrecognised key (e.g. a legacy or misspelled alias) is rejected.
PLAN_KEYS = {"profile", "accounts", "assets", "debts", "incomes", "expenses", "savingsPolicy", "benefitEstimates", "rrspDeductionLimit"}
PROFILE_KEYS = {"birthYear", "currentAge", "province", "endAge"}
ACCOUNT_KEYS = {"id", "name", "type", "balance", "bookValue", "assetMix", "interestRate", "rrifConversionAge"}
MIX_KEYS = {"equity", "bond", "cash"}
ASSET_KEYS = {"id", "name", "kind", "value", "appreciationRate", "sellEvent"}
SELL_KEYS = {"age", "costsPct"}
DEBT_KEYS = {"id", "kind", "rate", "termYears", "amortizationYears", "balance", "monthlyPayment", "paymentFrequency"}
INCOME_KEYS = {
    "id", "kind", "name", "annualAmount", "startAge", "endAge", "endAtRetirement", "raiseRate", "bonusRate",
    "employmentContribution", "assumeFullRrspContribution",
}
CONTRIBUTION_KEYS = {"accountId", "personal", "company", "recovery"}
CONTRIBUTION_PART_KEYS = {"mode", "value"}
RECOVERY_KEYS = {"previousSalaryRate", "previousAnnualCap"}
EXPENSE_KEYS = {"id", "name", "annualAmount", "startAge", "endAge", "inflationRate"}
STEP_KEYS = {"id", "priority", "target", "perYearCap", "untilAge", "matchRate"}
OVERRIDE_KEYS = {"retirementAge", "returnAssumptions", "withdrawalOrder"}
SCENARIO_KEYS = {
    "id", "name", "basePlanId", "simMode", "overrides", "mcConfig", "historicalConfig", "benefits", "payroll",
    "withdrawalStrategy",
}
# The base scenario has no identity; its run settings sit beside the override fields.
BASE_SCENARIO_KEYS = (SCENARIO_KEYS - {"id", "name", "basePlanId", "overrides"}) | OVERRIDE_KEYS


def _closed(obj, allowed: set, what: str) -> None:
    if not isinstance(obj, dict):
        raise ValueError(f"{what} must be an object")
    extra = sorted(set(obj) - allowed)
    if extra:
        raise ValueError(f"{what}: unrecognised field(s) {extra}")


# ----------------------------------------------------------------------- helpers


def _num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _nonneg(v, what: str) -> None:
    if not _num(v) or v < 0:
        raise ValueError(f"{what} must be a finite non-negative number (got {v!r})")


def _rate(v, what: str) -> None:
    if not _num(v) or v < -1:
        raise ValueError(f"{what} must be a finite rate of at least -100% (got {v!r})")


def _age(v, what: str) -> None:
    if isinstance(v, bool) or not isinstance(v, int) or not (0 <= v <= MAX_END_AGE):
        raise ValueError(f"{what} must be an integer age 0..{MAX_END_AGE} (got {v!r})")


# ----------------------------------------------------------------------- migrations (SPEC §1.3)


def _legacy_number(v, what: str, optional: bool = False):
    if v is None and optional:
        return None
    if not _num(v) or v < 0:
        raise ValueError(f"legacy {what} must be a finite non-negative number (got {v!r})")
    return v


def _migrate_1_to_2(data: dict) -> None:
    """Legacy employerContributionRate/AnnualCap -> employmentContribution (SPEC §1.3, Appendix A).

    Reads and removes account `depositPriority` / `annualDepositLimit` and income
    `employerContributionRate` / `employerContributionAnnualCap`. Unrecognised legacy shapes raise.

    SPEC-AMBIGUITY: "the first unique, valid RRSP by deposit priority" - implemented as: RRSP accounts sorted by
    depositPriority (missing = last, ties in plan order); the first is chosen only if no other RRSP shares its
    priority, otherwise (and with no RRSP) the destination is null.
    """
    for entry in data.get("plans", []):
        plan = entry.get("plan") if isinstance(entry, dict) else None
        if not isinstance(plan, dict):
            continue
        accounts = plan.get("accounts") or []
        for a in accounts:
            if not isinstance(a, dict):
                raise ValueError("legacy account entries must be objects")
            _legacy_number(a.get("depositPriority"), "depositPriority", optional=True)
            _legacy_number(a.get("annualDepositLimit"), "annualDepositLimit", optional=True)
        rrsps = [a for a in accounts if a.get("type") == "rrsp"]
        rrsps.sort(key=lambda a: a["depositPriority"] if a.get("depositPriority") is not None else math.inf)
        dest = None
        if rrsps:
            first = rrsps[0].get("depositPriority")
            tie = any(o.get("depositPriority") == first for o in rrsps[1:]) if first is not None else len(rrsps) > 1
            dest = None if tie else rrsps[0].get("id")
        for inc in plan.get("incomes") or []:
            if not isinstance(inc, dict):
                raise ValueError("legacy income entries must be objects")
            has_rate = "employerContributionRate" in inc
            if "employerContributionAnnualCap" in inc and not has_rate:
                raise ValueError("legacy employerContributionAnnualCap without employerContributionRate")
            if not has_rate:
                continue
            if inc.get("kind") != "employment":
                raise ValueError(f"legacy employerContributionRate on non-employment income {inc.get('id')!r}")
            if "employmentContribution" in inc:
                raise ValueError(f"income {inc.get('id')!r} has both legacy and current employer contribution fields")
            rate = _legacy_number(inc.pop("employerContributionRate"), "employerContributionRate")
            cap = _legacy_number(inc.pop("employerContributionAnnualCap", None), "employerContributionAnnualCap", optional=True)
            contrib = {
                "accountId": dest,
                "personal": {"mode": "fixed", "value": 0},
                "company": {"mode": "salary-percent", "value": rate},
            }
            if cap is not None:
                contrib["recovery"] = {"previousSalaryRate": rate, "previousAnnualCap": cap}
            inc["employmentContribution"] = contrib
        for a in accounts:
            a.pop("depositPriority", None)
            a.pop("annualDepositLimit", None)


def migrate(data: dict) -> dict:
    """Return a migrated deep copy at schemaVersion 3 (v0 -> v1 -> v2 -> v3, SPEC §1.3)."""
    if not isinstance(data, dict):
        raise ValueError("workspace export must be a JSON object")
    data = copy.deepcopy(data)
    version = data.get("schemaVersion", 0)
    if isinstance(version, bool) or not isinstance(version, int) or version < 0:
        raise ValueError(f"invalid schemaVersion: {version!r}")
    if version > SCHEMA_VERSION:
        raise ValueError(f"unsupported schemaVersion {version} (supported: <= {SCHEMA_VERSION})")
    if version < 1:
        version = 1  # 0 -> 1 only adds the version
    if version < 2:
        _migrate_1_to_2(data)
        version = 2
    if version < 3:
        version = 3  # 2 -> 3 only stamps the version on plan-file envelopes
    data["schemaVersion"] = version
    return data


# ----------------------------------------------------------------------- plan validation (SPEC §1.7)

REQUIRED_ARRAYS = ("accounts", "assets", "debts", "incomes", "expenses", "savingsPolicy")


def _unique_ids(items: list, section: str) -> None:
    ids = [i.get("id") for i in items]
    if any(not isinstance(i, str) or not i for i in ids):
        raise ValueError(f"every {section} entry needs a string id")
    if len(set(ids)) != len(ids):
        raise ValueError(f"duplicate IDs in {section}")


def _optional_age(d: dict, key: str, what: str) -> None:
    if d.get(key) is not None:
        _age(d[key], f"{what}.{key}")


def validate_plan(plan: dict) -> None:
    """Raise ValueError for any plan the app's validation would reject (SPEC §1.7)."""
    if not isinstance(plan, dict):
        raise ValueError("plan must be an object")
    _closed(plan, PLAN_KEYS, "plan")
    prof = plan.get("profile")
    if not isinstance(prof, dict):
        raise ValueError("plan.profile is required")
    _closed(prof, PROFILE_KEYS, "plan.profile")
    if prof.get("province") != "ON":
        raise ValueError("only Ontario (province 'ON') is supported")
    if isinstance(prof.get("birthYear"), bool) or not isinstance(prof.get("birthYear"), int):
        raise ValueError("profile.birthYear must be an integer")
    _age(prof.get("currentAge"), "profile.currentAge")
    _age(prof.get("endAge"), "profile.endAge")
    if prof["endAge"] < prof["currentAge"]:
        raise ValueError("profile.endAge must not be before currentAge")
    # SPEC-AMBIGUITY: SPEC lists required arrays but not whether an empty/missing one is rejected; missing is rejected.
    for key in REQUIRED_ARRAYS:
        if not isinstance(plan.get(key), list) or any(not isinstance(i, dict) for i in plan[key]):
            raise ValueError(f"plan.{key} must be an array of objects")
        _unique_ids(plan[key], key)

    if plan.get("rrspDeductionLimit") is not None:
        _nonneg(plan["rrspDeductionLimit"], "plan.rrspDeductionLimit")
    for a in plan["accounts"]:
        _closed(a, ACCOUNT_KEYS, f"account {a['id']}")
        if a.get("type") not in ACCOUNT_TYPES:
            raise ValueError(f"account {a['id']}: unsupported type {a.get('type')!r}")
        _nonneg(a.get("balance"), f"account {a['id']} balance")
        if a.get("bookValue") is not None:
            _nonneg(a["bookValue"], f"account {a['id']} bookValue")
        if a.get("interestRate") is not None:
            _rate(a["interestRate"], f"account {a['id']} interestRate")
        conv = a.get("rrifConversionAge")
        if conv is not None:
            if a.get("type") != "rrsp":
                raise ValueError(f"account {a['id']}: rrifConversionAge applies to rrsp accounts only")
            if isinstance(conv, bool) or not isinstance(conv, int) or not 55 <= conv <= 71:
                raise ValueError(f"account {a['id']}: rrifConversionAge must be an integer 55-71")
        mix = a.get("assetMix")
        if mix is not None:
            _closed(mix, MIX_KEYS, f"account {a['id']} assetMix")
            vals = [mix.get(k) for k in ("equity", "bond", "cash")]
            if any(not _num(v) or v < 0 or v > 1 for v in vals) or abs(sum(vals) - 1) > 1e-6:
                raise ValueError(f"account {a['id']}: assetMix must be non-negative and sum to 100%")
    for a in plan["assets"]:
        _closed(a, ASSET_KEYS, f"asset {a['id']}")
        if a.get("kind") not in ASSET_KINDS:
            raise ValueError(f"asset {a['id']}: unsupported kind {a.get('kind')!r}")
        _nonneg(a.get("value"), f"asset {a['id']} value")
        _rate(a.get("appreciationRate", 0.0), f"asset {a['id']} appreciationRate")
        sale = a.get("sellEvent")
        if sale is not None:
            _closed(sale, SELL_KEYS, f"asset {a['id']} sellEvent")
            _age(sale.get("age"), f"asset {a['id']} sellEvent.age")
            if not _num(sale.get("costsPct")) or not 0 <= sale["costsPct"] <= 1:
                raise ValueError(f"asset {a['id']}: sellEvent.costsPct must be a fraction 0..1")
    if len(plan["debts"]) > 1:
        raise ValueError("at most one mortgage is supported")
    for d in plan["debts"]:
        _closed(d, DEBT_KEYS, f"debt {d['id']}")
        if d.get("kind") not in DEBT_KINDS:
            raise ValueError(f"debt {d['id']}: unsupported kind {d.get('kind')!r}")
        if d.get("paymentFrequency") is not None and d["paymentFrequency"] not in PAYMENT_FREQUENCIES:
            raise ValueError(f"debt {d['id']}: unsupported paymentFrequency {d['paymentFrequency']!r}")
        _nonneg(d.get("balance"), f"debt {d['id']} balance")
        _nonneg(d.get("monthlyPayment"), f"debt {d['id']} payment")
        _rate(d.get("rate"), f"debt {d['id']} rate")
    for inc in plan["incomes"]:
        _closed(inc, INCOME_KEYS, f"income {inc['id']}")
        if inc.get("kind") not in INCOME_KINDS:
            raise ValueError(f"income {inc['id']}: unsupported kind {inc.get('kind')!r}")
        for flag in ("endAtRetirement", "assumeFullRrspContribution"):
            if flag in inc and not isinstance(inc[flag], bool):
                raise ValueError(f"income {inc['id']}.{flag} must be a JSON boolean (got {inc[flag]!r})")
        _nonneg(inc.get("annualAmount", 0.0), f"income {inc['id']} annualAmount")
        _rate(inc.get("raiseRate", 0.0), f"income {inc['id']} raiseRate")
        _age(inc.get("startAge"), f"income {inc['id']}.startAge")
        _optional_age(inc, "endAge", f"income {inc['id']}")
        if inc.get("bonusRate") is not None:
            _nonneg(inc["bonusRate"], f"income {inc['id']} bonusRate")
        ec = inc.get("employmentContribution")
        if ec is not None:
            if inc["kind"] != "employment" or not isinstance(ec, dict):
                raise ValueError(f"income {inc['id']}: employmentContribution is only valid on an employment income")
            _closed(ec, CONTRIBUTION_KEYS, f"income {inc['id']} employmentContribution")
            if ec.get("accountId") is not None and not isinstance(ec["accountId"], str):
                raise ValueError(f"income {inc['id']}: employmentContribution.accountId must be a string or null")
            for part in ("personal", "company"):
                spec = ec.get(part)
                if not isinstance(spec, dict):
                    raise ValueError(f"income {inc['id']}: employmentContribution.{part} is required")
                _closed(spec, CONTRIBUTION_PART_KEYS, f"income {inc['id']} employmentContribution.{part}")
                contribution_mode(spec.get("mode"), part)
                _nonneg(spec.get("value"), f"income {inc['id']} {part} contribution")
            rec = ec.get("recovery")
            if rec is not None:
                _closed(rec, RECOVERY_KEYS, f"income {inc['id']} employmentContribution.recovery")
                _nonneg(rec.get("previousSalaryRate"), f"income {inc['id']} recovery.previousSalaryRate")
                if rec.get("previousAnnualCap") is not None:
                    _nonneg(rec["previousAnnualCap"], f"income {inc['id']} recovery.previousAnnualCap")
    for e in plan["expenses"]:
        _closed(e, EXPENSE_KEYS, f"expense {e['id']}")
        _nonneg(e.get("annualAmount"), f"expense {e['id']} annualAmount")
        _rate(e.get("inflationRate", 0.0), f"expense {e['id']} inflationRate")
        _age(e.get("startAge"), f"expense {e['id']}.startAge")
        _optional_age(e, "endAge", f"expense {e['id']}")
    for s in plan["savingsPolicy"]:
        _closed(s, STEP_KEYS, f"savings step {s['id']}")
        step_kind(s)
        if s.get("matchRate") is not None:
            _nonneg(s["matchRate"], f"savings step {s['id']} matchRate")
        if s.get("perYearCap") is not None:
            _nonneg(s["perYearCap"], f"savings step {s['id']} perYearCap")
        _optional_age(s, "untilAge", f"savings step {s['id']}")


# ----------------------------------------------------------------------- scenario resolution (SPEC §1.4)


def _flags(d, keys: tuple[str, ...], what: str) -> dict:
    """Exactly the given keys, each a JSON boolean (SPEC Appendix A); strings/numbers/null are rejected."""
    if not isinstance(d, dict) or set(d) != set(keys):
        raise ValueError(f"{what} must be an object with exactly the boolean fields {list(keys)}")
    for k in keys:
        if not isinstance(d[k], bool):
            raise ValueError(f"{what}.{k} must be a JSON boolean (got {d[k]!r})")
    return {k: d[k] for k in keys}


def _validate_order(order) -> list:
    if not isinstance(order, list) or any(o not in ("tfsa", "rrsp", "nonreg", "cash") for o in order):
        raise ValueError(f"invalid withdrawalOrder: {order!r}")
    for t in ("tfsa", "rrsp", "nonreg"):
        if order.count(t) != 1:
            raise ValueError(f"withdrawalOrder must contain {t} exactly once")
    if order.count("cash") > 1:
        raise ValueError("withdrawalOrder may contain cash at most once")
    return list(order)


def _validate_returns(r) -> dict:
    _closed(r, MIX_KEYS, "returnAssumptions")
    for k in ("equity", "bond", "cash"):
        _rate(r.get(k), f"returnAssumptions.{k}")
    return {k: r[k] for k in ("equity", "bond", "cash")}


def validate_scenario_object(sc, plan_id) -> None:
    """Validate one saved delta scenario (keys, required fields, overrides, flags); selected or not (SPEC §1.4, §1.7)."""
    _closed(sc, SCENARIO_KEYS, "scenario")
    label = f"scenario {sc.get('name', sc.get('id'))!r}"
    for key in ("id", "name", "basePlanId", "simMode", "overrides"):
        if sc.get(key) is None:
            raise ValueError(f"{label} is missing required field {key}")
    # SPEC-AMBIGUITY: a basePlanId that is neither the plan id nor "unsaved" is rejected (SPEC does not say).
    if sc["basePlanId"] not in ("unsaved", plan_id):
        raise ValueError(f"{label}: basePlanId does not match the plan")
    if sc["simMode"] not in SIM_MODES:
        raise ValueError(f"{label}: unknown simMode {sc['simMode']!r}")
    ov = sc["overrides"]
    _closed(ov, OVERRIDE_KEYS, f"{label} overrides")
    if "retirementAge" in ov:
        _age(ov["retirementAge"], f"{label} retirementAge")
    if "returnAssumptions" in ov:
        _validate_returns(ov["returnAssumptions"])
    if "withdrawalOrder" in ov:
        _validate_order(ov["withdrawalOrder"])
    if sc.get("benefits") is not None:
        _flags(sc["benefits"], ("cpp", "oas", "gis"), f"{label} benefits")
    if sc.get("payroll") is not None:
        _flags(sc["payroll"], ("cpp", "ei", "cppOptOut65to69"), f"{label} payroll")
    if sc.get("withdrawalStrategy") is not None and sc["withdrawalStrategy"] not in STRATEGIES:
        raise ValueError(f"{label}: unsupported withdrawalStrategy {sc['withdrawalStrategy']!r}")


def resolve_scenario(workspace: dict, selector: str | None, plan_id: str, profile: dict) -> Scenario:
    """Resolve the base scenario (selector None) or a delta scenario by id or name (SPEC §1.4-1.5)."""
    base = workspace.get("baseScenario")
    base = {} if base is None else base
    _closed(base, BASE_SCENARIO_KEYS, "baseScenario")
    delta = None
    if selector is not None:
        matches = [s for s in workspace.get("scenarios", []) if s.get("id") == selector]
        if not matches:
            matches = [s for s in workspace.get("scenarios", []) if s.get("name") == selector]
        if not matches:
            raise ValueError(f"scenario {selector!r} not found (by id or name)")
        delta = matches[0]
    mode = (delta or base).get("simMode", "deterministic")
    if mode not in SIM_MODES:
        raise ValueError(f"unknown simMode {mode!r}")
    if mode != "deterministic":
        raise ValueError(f"only deterministic simMode is supported (got {mode!r})")
    ov = (delta or {}).get("overrides")
    ov = {} if ov is None else ov
    _closed(ov, OVERRIDE_KEYS, "scenario overrides")

    retirement = ov.get("retirementAge", base.get("retirementAge", 65))
    _age(retirement, "retirementAge")
    returns = _validate_returns(ov.get("returnAssumptions", base.get("returnAssumptions", DEFAULT_RETURNS)))
    order = _validate_order(ov.get("withdrawalOrder", base.get("withdrawalOrder", DEFAULT_ORDER)))

    def inherited(key: str):
        """delta -> base -> None (SPEC §1.4)."""
        if delta is not None and delta.get(key) is not None:
            return delta[key]
        return base.get(key)

    raw_ben = inherited("benefits")
    ben = {"cpp": True, "oas": True, "gis": True} if raw_ben is None else _flags(raw_ben, ("cpp", "oas", "gis"), "benefits")
    strategy = inherited("withdrawalStrategy")
    strategy = "manual" if strategy is None else strategy
    if strategy not in STRATEGIES:
        raise ValueError(f"unsupported withdrawalStrategy {strategy!r}")
    raw_pay = inherited("payroll")
    payroll = None
    if raw_pay is not None:
        f = _flags(raw_pay, ("cpp", "ei", "cppOptOut65to69"), "payroll")
        payroll = Payroll(f["cpp"], f["ei"], f["cppOptOut65to69"])
    return Scenario(
        id=delta["id"] if delta else "base",
        name=delta["name"] if delta else "Base scenario",
        retirement_age=retirement,
        returns=returns,
        withdrawal_order=order,
        cpp=ben["cpp"],
        oas=ben["oas"],
        gis=ben["gis"],
        strategy=strategy,
        payroll=payroll,
    )


# ----------------------------------------------------------------------- entry points


def check_envelope(data: dict) -> dict:
    """Return the single plan entry or raise ValueError (SPEC §1.1-1.2)."""
    plans = data.get("plans")
    if not isinstance(plans, list) or not plans:
        raise ValueError("workspace contains no plan")
    if len(plans) > 1:
        raise ValueError("workspace contains multiple plans; exactly one is supported")
    entry = plans[0]
    if not isinstance(entry, dict) or not isinstance(entry.get("plan"), dict) or not isinstance(entry.get("meta"), dict):
        raise ValueError("plan entry must have meta and plan")
    scenarios = data.get("scenarios", [])
    if not isinstance(scenarios, list) or any(not isinstance(sc, dict) for sc in scenarios):
        raise ValueError("scenarios must be an array of objects")
    ids = [sc.get("id") for sc in scenarios]
    if len(set(ids)) != len(ids):
        raise ValueError("duplicate scenario IDs")
    for sc in scenarios:  # every saved scenario is validated, not only the selected one
        validate_scenario_object(sc, entry["meta"].get("id"))
    return entry


def load_workspace(data: dict, selector: str | None = None) -> tuple[dict, Scenario]:
    """Migrate, validate and resolve a parsed export into (plan, scenario)."""
    data = migrate(data)
    entry = check_envelope(data)
    plan = entry["plan"]
    validate_plan(plan)
    scenario = resolve_scenario(data, selector, entry["meta"].get("id"), plan["profile"])
    return plan, scenario


def load_file(path: str, selector: str | None = None) -> tuple[dict, Scenario]:
    """Read an export file and return (plan, scenario)."""
    with open(path, encoding="utf-8") as fh:
        try:
            data = json.load(fh)
        except json.JSONDecodeError as exc:
            raise ValueError(f"{os.path.basename(path)} is not valid JSON: {exc}") from exc
    return load_workspace(data, selector)
