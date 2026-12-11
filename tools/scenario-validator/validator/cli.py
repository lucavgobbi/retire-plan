"""Command line: expected / compare / check (run as ``python3 -m validator``)."""

from __future__ import annotations

import argparse
import glob
import json
import math
import os
import sys

from .load import load_file
from .output import YearResult, year_subset
from .simulate import simulate

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MARGINAL_TOL = 1e-4
CHECK_TOL = 0.005
SUMMARY_TOL = 1.00
_MISSING = object()


def build_expected(path: str, selector: str | None = None, draws_path: str | None = None) -> dict:
    """Run the oracle on a workspace export and return the output document."""
    plan, scenario = load_file(path, selector)
    draws = None
    if draws_path:
        with open(draws_path, encoding="utf-8") as fh:
            raw = json.load(fh)
        draws = {int(k): float(v) for k, v in raw.items()}
    result = simulate(plan, scenario, planned_draws=draws)
    return {
        "source": os.path.basename(path),
        "scenario": {"id": scenario.id, "name": scenario.name},
        "years": [year_subset(y) for y in result.years],
        "summary": result.summary,
    }


def _flatten(d: dict, prefix: str = "") -> dict:
    out = {}
    for k, v in d.items():
        key = f"{prefix}{k}"
        if isinstance(v, dict):
            out.update(_flatten(v, key + "."))
        else:
            out[key] = v
    return out


def _finite(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _required_year_fields() -> list[str]:
    """Every flat field path an expected year must carry (the full output subset, SPEC §13)."""
    return [k for k in _flatten(year_subset(YearResult(age=0))) if k != "age"]


REQUIRED_YEAR_FIELDS = _required_year_fields()
# SPEC §13 / docs/assumptions.md: the engine omits these when zero ("present only when positive", optional cash
# fields, additive otherAssets). Only on the ACTUAL side may they be absent, and then count as 0.
OPTIONAL_ACTUAL_FIELDS = {
    "taxRefund", "withdrawals.cash", "contributions.cash", "balances.otherAssets",
    "tax.ontarioHealthPremium", "tax.ontarioTaxReduction", "tax.ontarioLift", "cashflow.mortgagePayoffFromSale",
}


def _index_years(years, side: str, diffs: list[dict]) -> dict:
    """age -> flattened year; duplicate or non-integer ages are mismatches (never silently collapsed)."""
    out: dict = {}
    for y in years:
        age = y.get("age") if isinstance(y, dict) else None
        if isinstance(age, bool) or not isinstance(age, int):
            diffs.append({"age": None, "field": f"<{side} year without integer age>", "expected": None, "actual": None, "delta": None})
        elif age in out:
            diffs.append({"age": age, "field": f"<duplicate age in {side}>", "expected": None, "actual": None, "delta": None})
        else:
            out[age] = _flatten(y)
    return out


def diff_years(expected: list[dict], actual: list[dict], tol: float) -> list[dict]:
    """Field-by-field differences over the full required year schema.

    Every required field must be present and finite in the expected year; a missing, non-numeric or non-finite
    value on either side is a mismatch (never read as 0). The only exception is OPTIONAL_ACTUAL_FIELDS on the
    actual side. Duplicate ages in either list are mismatches.
    """
    diffs: list[dict] = []
    exp_by_age = _index_years(expected, "expected", diffs)
    act_by_age = _index_years(actual, "actual", diffs)
    for age, ey in exp_by_age.items():
        ay = act_by_age.get(age)
        if ay is None:
            diffs.append({"age": age, "field": "<year missing>", "expected": None, "actual": None, "delta": None})
            continue
        fields = list(REQUIRED_YEAR_FIELDS) + [f for f in ey if f not in REQUIRED_YEAR_FIELDS and f != "age"]
        for field in fields:
            ev = ey.get(field, _MISSING)
            av = ay.get(field, _MISSING)
            if av is _MISSING and field in OPTIONAL_ACTUAL_FIELDS:
                av = 0.0
            if not _finite(ev) or not _finite(av):
                problem = "expected-missing" if ev is _MISSING else "missing" if av is _MISSING else "invalid"
                diffs.append(
                    {
                        "age": age,
                        "field": field,
                        "expected": None if ev is _MISSING else ev,
                        "actual": None if av is _MISSING else av,
                        "delta": None,
                        "problem": problem,
                    }
                )
                continue
            limit = MARGINAL_TOL if field == "tax.marginalRate" else tol
            if abs(av - ev) > limit:
                diffs.append({"age": age, "field": field, "expected": ev, "actual": av, "delta": av - ev})
    for age in sorted(set(act_by_age) - set(exp_by_age)):
        diffs.append({"age": age, "field": "<extra year>", "expected": None, "actual": None, "delta": None})
    return diffs


def diff_documents(
    stored: dict, fresh: dict, year_tol: float = CHECK_TOL, summary_tol: float = SUMMARY_TOL, require_identity: bool = True
) -> list[dict]:
    """Years plus scenario identity and summary (success, failureAge, finalNetWorth +/- summary_tol).

    Identity is compared when both documents carry `scenario`; with `require_identity` it must be present.
    Both documents must have a non-empty `years` list.
    """
    diffs = []
    for side, doc in (("expected", stored), ("actual", fresh)):
        if not isinstance(doc.get("years"), list) or not doc["years"]:
            diffs.append({"age": None, "field": f"<{side} document has no years>", "expected": None, "actual": None, "delta": None})
    if diffs:
        return diffs
    if require_identity or ("scenario" in stored and "scenario" in fresh):
        for key in ("id", "name"):
            a, b = (stored.get("scenario") or {}).get(key), (fresh.get("scenario") or {}).get(key)
            if a is None or a != b:
                diffs.append({"age": None, "field": f"scenario.{key}", "expected": a, "actual": b, "delta": None})
    ss, fs = stored.get("summary") or {}, fresh.get("summary") or {}
    for key in ("success", "failureAge"):
        if ss.get(key, _MISSING) != fs.get(key, _MISSING):
            diffs.append({"age": None, "field": f"summary.{key}", "expected": ss.get(key), "actual": fs.get(key), "delta": None})
    a, b = ss.get("finalNetWorth"), fs.get("finalNetWorth")
    if not _finite(a) or not _finite(b):
        diffs.append({"age": None, "field": "summary.finalNetWorth", "expected": a, "actual": b, "delta": None, "problem": "invalid"})
    elif abs(a - b) > summary_tol:
        diffs.append({"age": None, "field": "summary.finalNetWorth", "expected": a, "actual": b, "delta": b - a})
    return diffs + diff_years(stored["years"], fresh["years"], year_tol)


def cmd_expected(args) -> int:
    doc = build_expected(args.scenario_file, args.scenario, args.planned_draws)
    text = json.dumps(doc, indent=2) + "\n"
    if args.output:
        with open(args.output, "w", encoding="utf-8") as fh:
            fh.write(text)
    else:
        sys.stdout.write(text)
    return 0


def _load_document(path: str) -> dict:
    """A comparison document: {"years": [...], "summary": {...}}; a bare non-empty year list is also accepted."""
    with open(path, encoding="utf-8") as fh:
        doc = json.load(fh)
    if isinstance(doc, list):
        doc = {"years": doc}
    if not isinstance(doc, dict) or not isinstance(doc.get("years"), list) or not doc["years"]:
        raise ValueError(f"{os.path.basename(path)}: document must contain a non-empty `years` list")
    return doc


def cmd_compare(args) -> int:
    expected, actual = _load_document(args.expected), _load_document(args.actual)
    if "summary" not in expected and "summary" not in actual:
        # bare year lists carry no summary on either side: compare years only
        diffs = diff_years(expected["years"], actual["years"], args.tol)
    else:
        diffs = diff_documents(expected, actual, args.tol, args.tol, require_identity=False)
    if args.json:
        print(json.dumps({"pass": not diffs, "diffs": diffs}, indent=2))
    elif not diffs:
        print("PASS: no differences beyond tolerance")
    else:
        first = diffs[0]
        print(f"FAIL: {len(diffs)} difference(s); first divergence at age {first['age']}, field {first['field']}")
        print(f"{'age':>4}  {'field':<28} {'expected':>16} {'actual':>16} {'delta':>14}")
        for d in diffs[:30]:
            if d["delta"] is None:
                note = d.get("problem") or f"{d['expected']!r} vs {d['actual']!r}"
                print(f"{d['age']!s:>4}  {d['field']:<28} {note}")
            else:
                print(f"{d['age']!s:>4}  {d['field']:<28} {d['expected']:>16.6f} {d['actual']:>16.6f} {d['delta']:>14.6f}")
        if len(diffs) > 30:
            print(f"... and {len(diffs) - 30} more")
    return 1 if diffs else 0


def check_fixtures(root: str, write: bool) -> int:
    """Regenerate each fixture's expected output and diff it against expected/<name>.json (or rewrite it)."""
    fixtures = sorted(glob.glob(os.path.join(root, "fixtures", "*.json")))
    fixtures = [f for f in fixtures if not f.endswith((".planned-draws.json", "manifest.json"))]
    if not fixtures:
        print("error: no fixtures found", file=sys.stderr)
        return 1
    if write:
        os.makedirs(os.path.join(root, "expected"), exist_ok=True)
    manifest_path = os.path.join(root, "fixtures", "manifest.json")
    selectors: dict = {}
    if os.path.exists(manifest_path):
        with open(manifest_path, encoding="utf-8") as fh:
            selectors = json.load(fh).get("scenarioByFixture", {})  # fixture file -> scenario id/name
    failed = 0
    for fx in fixtures:
        name = os.path.splitext(os.path.basename(fx))[0]
        draws = os.path.join(root, "fixtures", f"{name}.planned-draws.json")
        try:
            doc = build_expected(fx, selectors.get(os.path.basename(fx)), draws if os.path.exists(draws) else None)
        except ValueError as exc:
            print(f"FAIL {name}: {exc}")
            failed += 1
            continue
        target = os.path.join(root, "expected", f"{name}.json")
        if write:
            with open(target, "w", encoding="utf-8") as fh:
                fh.write(json.dumps(doc, indent=2) + "\n")
            print(f"wrote {target}")
            continue
        if not os.path.exists(target):
            print(f"FAIL {name}: expected/{name}.json missing")
            failed += 1
            continue
        with open(target, encoding="utf-8") as fh:
            stored = json.load(fh)
        diffs = diff_documents(stored, doc)
        print(f"{'FAIL' if diffs else 'PASS'} {name}" + (f" ({len(diffs)} diffs, first {diffs[0]['age']}/{diffs[0]['field']})" if diffs else ""))
        failed += bool(diffs)
    return 1 if failed else 0


def cmd_check(args) -> int:
    return check_fixtures(ROOT, args.write)


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="validator", description="Independent retirement projection oracle")
    sub = p.add_subparsers(dest="cmd", required=True)
    e = sub.add_parser("expected", help="compute expected results for a workspace export")
    e.add_argument("scenario_file")
    e.add_argument("--scenario", help="scenario id or name (default: base scenario)")
    e.add_argument("--planned-draws", help="JSON {age: gross RRSP draw} for tax-minimizing scenarios")
    e.add_argument("-o", "--output")
    e.set_defaults(fn=cmd_expected)
    c = sub.add_parser("compare", help="diff expected vs actual engine output")
    c.add_argument("expected")
    c.add_argument("actual")
    c.add_argument("--tol", type=float, default=1.00)
    c.add_argument("--json", action="store_true")
    c.set_defaults(fn=cmd_compare)
    k = sub.add_parser("check", help="regenerate fixtures' expected output and diff (or --write)")
    k.add_argument("--write", action="store_true")
    k.set_defaults(fn=cmd_check)
    args = p.parse_args(argv)
    try:
        return args.fn(args)
    except ValueError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
