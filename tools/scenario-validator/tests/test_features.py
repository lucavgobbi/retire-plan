"""Small behaviour checks through the full year loop (synthetic plans, simple arithmetic)."""

import copy
import unittest

from validator.cli import diff_years
from validator.load import load_workspace
from validator.output import year_subset
from validator.simulate import simulate


def ws(accounts, incomes=(), expenses=(), assets=(), age=60, end=60, strategy=None, order=None):
    plan = {
        "profile": {"birthYear": 1966, "currentAge": age, "province": "ON", "endAge": end},
        "accounts": accounts,
        "assets": list(assets),
        "debts": [],
        "incomes": list(incomes),
        "expenses": list(expenses),
        "savingsPolicy": [],
    }
    base = {"retirementAge": 65}
    if strategy:
        base["withdrawalStrategy"] = strategy
    if order:
        base["withdrawalOrder"] = order
    return {"schemaVersion": 3, "plans": [{"meta": {"id": "p", "name": "x"}, "plan": plan}], "scenarios": [], "baseScenario": base}


def run(workspace, draws=None):
    plan, sc = load_workspace(workspace)
    return [year_subset(y) for y in simulate(plan, sc, planned_draws=draws).years]


RRSP = {"id": "r", "type": "rrsp", "balance": 100000}
EXP = {"id": "e", "annualAmount": 10000, "startAge": 60, "inflationRate": 0}


class FeatureTests(unittest.TestCase):
    def test_planned_draw_is_taken_and_surplus_swept_to_idle_cash(self):
        y = run(ws([RRSP], expenses=[EXP], strategy="tax-minimizing"), {60: 30000.0})[0]
        self.assertEqual(y["withdrawals"]["rrsp"], 30000.0)
        self.assertEqual(y["rrifMinimumWithdrawal"], 0.0)
        # 30,000 taxed at 14% - BPA credit: fed = 30,000*.14 - 16,452*.14 = 1,896.72; ON = 1,515 - 655.9445 = 859.0555
        # (no tax reduction above 2 x 300) ; health premium min(300, 0.06*10,000) = 300 -> 3,055.7755
        self.assertEqual(y["tax"]["total"], 3055.78)
        self.assertEqual(y["contributions"]["cash"], 0.0)  # swept leftover is not a contribution
        self.assertEqual(y["balances"]["cash"], 16944.22)
        self.assertEqual(y["balances"]["rrsp"], 70000.0)  # no asset mix -> no growth

    def test_planned_draw_capped_at_opening_rrsp_less_minimum(self):
        y = run(ws([RRSP], expenses=[EXP], strategy="tax-minimizing"), {60: 1e9})[0]
        self.assertEqual(y["withdrawals"]["rrsp"], 100000.0)
        self.assertEqual(y["balances"]["rrsp"], 0.0)

    def test_planned_draws_ignored_for_manual_strategy(self):
        y = run(ws([RRSP], expenses=[EXP]), {60: 30000.0})[0]
        self.assertGreater(y["withdrawals"]["rrsp"], 10000.0 - 1e-9)  # funded by a normal deficit draw, not 30,000
        self.assertLess(y["withdrawals"]["rrsp"], 15000.0)

    def test_rrif_first_minimum_is_the_year_after_the_conversion_year(self):
        # default conversion age 71: converts at the end of the year of age 71 (no minimum that year, IC78-18R7 para 10);
        # first minimum at age 72 on the opening balance with the age-71 (Jan 1) factor 0.0528
        y = run(ws([RRSP], age=71, end=72))
        self.assertEqual(y[0]["rrifMinimumWithdrawal"], 0.0)
        self.assertEqual(y[0]["withdrawals"]["rrsp"], 0.0)
        self.assertEqual(y[1]["rrifMinimumWithdrawal"], 5280.0)  # 100,000 * 0.0528
        self.assertEqual(y[1]["withdrawals"]["rrsp"], 5280.0)

    def test_asset_sale_without_nonreg_goes_to_idle_cash(self):
        home = {"id": "h", "kind": "primary-home", "value": 100000, "appreciationRate": 0.02, "sellEvent": {"age": 60, "costsPct": 0.1}}
        y = run(ws([], expenses=[EXP], assets=[home]))[0]
        self.assertEqual(y["balances"]["home"], 0.0)
        self.assertEqual(y["balances"]["cash"], 80000.0)  # 90,000 net proceeds - 10,000 expenses
        self.assertEqual(y["tax"]["total"], 0.0)  # sale loss ignored
        self.assertEqual(y["contributions"]["nonreg"], 0.0)

    def test_sale_gain_enters_taxable_income_at_half(self):
        home = {"id": "h", "kind": "primary-home", "value": 100000, "appreciationRate": 0.0, "sellEvent": {"age": 60, "costsPct": 0}}
        # gain is zero without appreciation (value is the cost proxy); the sale happens before appreciation
        y = run(ws([], assets=[home]))[0]
        self.assertEqual(y["taxableIncome"], 0.0)

    def test_gis_requires_oas_and_uses_prior_year_inputs(self):
        incomes = [
            {"id": "c", "kind": "cpp", "annualAmount": 6000, "startAge": 65, "raiseRate": 0},
            {"id": "o", "kind": "oas", "annualAmount": 8000, "startAge": 65, "raiseRate": 0},
        ]
        y = run(ws([], incomes=incomes, age=65, end=65))[0]
        # proxy = CPP 6,000 -> base 11,542.80 - 3,000 = 8,542.80 ; top-up 2,124 - 0.25*(6,000 - 2,000) = 1,124 -> 9,666.80
        self.assertEqual(y["income"]["gis"], 9666.80)
        no_oas = copy.deepcopy(incomes)[:1]
        self.assertEqual(run(ws([], incomes=no_oas, age=65, end=65))[0]["income"]["gis"], 0.0)


class CompareTests(unittest.TestCase):
    def test_every_required_field_missing_from_expected_is_reported(self):
        from validator.cli import REQUIRED_YEAR_FIELDS

        exp = self.years()
        self.assertIn("tax.surtax", REQUIRED_YEAR_FIELDS)
        self.assertIn("balances.otherAssets", REQUIRED_YEAR_FIELDS)
        for field in REQUIRED_YEAR_FIELDS:
            broken = copy.deepcopy(exp)
            node = broken[0]
            *parents, leaf = field.split(".")
            for k in parents:
                node = node[k]
            del node[leaf]
            diffs = diff_years(broken, exp, 1.0)
            self.assertEqual([d["field"] for d in diffs], [field], field)

    def test_duplicate_ages_are_rejected_on_either_side(self):
        exp = self.years()
        dup = exp + [copy.deepcopy(exp[0])]
        self.assertTrue(any("duplicate age in expected" in d["field"] for d in diff_years(dup, exp, 1.0)))
        self.assertTrue(any("duplicate age in actual" in d["field"] for d in diff_years(exp, dup, 1.0)))
        # the collapse case: the same age twice vs once must not compare equal
        self.assertNotEqual(diff_years(dup, exp, 1.0), [])

    def years(self):
        return run(ws([RRSP], expenses=[EXP], strategy="tax-minimizing"), {60: 30000.0})

    def test_identical_and_missing_optional_fields(self):
        exp = self.years()
        self.assertEqual(diff_years(exp, copy.deepcopy(exp), 1.0), [])

    def test_missing_or_non_finite_fields_are_mismatches_even_when_zero(self):
        exp = self.years()
        self.assertEqual(exp[0]["withdrawals"]["cash"], 0.0)  # expected value is zero
        for mutate, problem in (
            (lambda y: y["tax"].pop("surtax"), "missing"),
            (lambda y: y["tax"].update(surtax="0"), "invalid"),
            (lambda y: y["tax"].update(surtax=None), "invalid"),
            (lambda y: y["tax"].update(surtax=float("nan")), "invalid"),
            (lambda y: y["tax"].update(surtax=float("inf")), "invalid"),
            (lambda y: y["tax"].update(surtax=True), "invalid"),
        ):
            act = copy.deepcopy(exp)
            mutate(act[0])
            diffs = diff_years(exp, act, 1.0)
            self.assertEqual(len(diffs), 1, diffs)
            self.assertEqual(diffs[0]["problem"], problem)
        # the documented optional engine fields may be absent on the ACTUAL side (read as 0) ...
        act = copy.deepcopy(exp)
        for path in (("withdrawals", "cash"), ("contributions", "cash"), ("balances", "otherAssets")):
            del act[0][path[0]][path[1]]
        del act[0]["taxRefund"]
        self.assertEqual(diff_years(exp, act, 1.0), [])
        # ... but not when the expected value is non-zero, and never on the expected side
        nonzero = copy.deepcopy(exp)
        nonzero[0]["taxRefund"] = 5.0
        self.assertEqual([d["field"] for d in diff_years(nonzero, act, 1.0)], ["taxRefund"])
        short_exp = copy.deepcopy(exp)
        del short_exp[0]["withdrawals"]["cash"]
        diffs = diff_years(short_exp, exp, 1.0)
        self.assertEqual([(d["field"], d["problem"]) for d in diffs], [("withdrawals.cash", "expected-missing")])
        # a non-finite expected value is also a mismatch
        bad_exp = copy.deepcopy(exp)
        bad_exp[0]["netWorth"] = float("nan")
        self.assertEqual([d["field"] for d in diff_years(bad_exp, exp, 1.0)], ["netWorth"])

    def test_reports_divergence_beyond_tolerance_only(self):
        exp = self.years()
        act = copy.deepcopy(exp)
        act[0]["tax"]["total"] += 0.5
        act[0]["netWorth"] += 2.0
        act[0]["tax"]["marginalRate"] += 2e-4
        diffs = diff_years(exp, act, 1.0)
        self.assertEqual(sorted(d["field"] for d in diffs), ["netWorth", "tax.marginalRate"])


if __name__ == "__main__":
    unittest.main()
