"""Two-year end-to-end scenario computed by hand (all numbers synthetic).

Setup: birth year 1986, ages 40-41 (calendar 2026-2027), Ontario. One TFSA of 100,000 (100% equity at 5%),
taxable "other" income 20,000/yr (no raise), expenses 30,000/yr (no inflation), no payroll, no benefits,
default withdrawal order (TFSA first), no savings policy. Tables: bundled ca-2026.json.

Year 1 (age 40, calendar 2026, n = 0 indexation years)
  taxable income = 20,000
  federal: 20,000 * 0.14 = 2,800.00; credits (16,452 BPA; no employment, no age/pension amounts) = 16,452 * 0.14 = 2,303.28
           -> 496.72
  Ontario: 20,000 * 0.0505 = 1,010.00; credit 12,989 * 0.0505 = 655.9445 -> 354.0555 (no surtax)
  Ontario tax reduction: 2 * 300 - 354.0555 = 245.9445; LIFT 0 (no employment income); health premium 0 (TI = 20,000
  is not above 20,000)  -> Ontario total 354.0555 - 245.9445 = 108.111
  total tax = 496.72 + 108.111 = 604.831 -> 604.83 for the cash comparison
  spendable = 20,000; obligation = 30,000 + 604.83 = 30,604.83 -> deficit 10,604.83, all from the TFSA (tax-free)
  TFSA after draw = 100,000 - 10,604.83 = 89,395.17; * 1.05 = 93,864.9285 -> 93,864.93
  TFSA room: 109,000 - 0 + 10,604.83 + 7,000 = 126,604.83
  marginal rate: an extra 100 -> federal 0.14; Ontario tax 354 lies in 300-600 where reduction = 600 - tax, so the
           net Ontario slope is 2 * 0.0505 = 0.101; health premium 6% above 20,000 = 0.06 -> 0.301

Year 2 (age 41, calendar 2027, n = 1: federal x1.02, Ontario x1.019)
  federal BPA 16,452 * 1.02 = 16,781.04 -> credit 2,349.3456; tax 2,800 - 2,349.3456 = 450.6544
  Ontario BPA 12,989 * 1.019 = 13,235.791 -> credit 668.4074455; tax 1,010 - 668.4074455 = 341.5925545
  Ontario reduction: 2 * 300 * 1.019 = 611.4 - 341.5925545 = 269.8074455 ; Ontario total 71.785109 ; premium 0
  total 450.6544 + 71.785109 = 522.439509 -> 522.44; obligation 30,522.44 -> deficit 10,522.44
  TFSA = 93,864.93 - 10,522.44 = 83,342.49; * 1.05 = 87,509.6145 -> 87,509.61
  TFSA room: 126,604.83 + 10,522.44 + 7,000 = 144,127.27
"""

import unittest

from validator.load import load_workspace
from validator.output import year_subset
from validator.simulate import simulate


def build():
    plan = {
        "profile": {"birthYear": 1986, "currentAge": 40, "province": "ON", "endAge": 41},
        "accounts": [{"id": "t", "type": "tfsa", "balance": 100000, "assetMix": {"equity": 1, "bond": 0, "cash": 0}}],
        "assets": [],
        "debts": [],
        "incomes": [{"id": "o", "kind": "other", "annualAmount": 20000, "startAge": 40, "raiseRate": 0}],
        "expenses": [{"id": "e", "annualAmount": 30000, "startAge": 40, "inflationRate": 0}],
        "savingsPolicy": [],
    }
    return {"schemaVersion": 3, "plans": [{"meta": {"id": "p", "name": "x"}, "plan": plan}], "scenarios": []}


class E2ESmallTests(unittest.TestCase):
    def setUp(self):
        plan, scenario = load_workspace(build())
        self.years = [year_subset(y) for y in simulate(plan, scenario).years]

    def test_year_one(self):
        y = self.years[0]
        self.assertEqual(y["age"], 40)
        self.assertEqual(y["income"]["other"], 20000.0)
        self.assertEqual(y["taxableIncome"], 20000.0)
        self.assertEqual(y["tax"]["federal"], 496.72)
        self.assertEqual(y["tax"]["provincial"], 354.06)
        self.assertEqual(y["tax"]["surtax"], 0.0)
        self.assertEqual(y["tax"]["ontarioTaxReduction"], 245.94)
        self.assertEqual(y["tax"]["ontarioLift"], 0.0)
        self.assertEqual(y["tax"]["ontarioHealthPremium"], 0.0)
        self.assertEqual(y["tax"]["total"], 604.83)
        self.assertAlmostEqual(y["tax"]["marginalRate"], 0.301, places=6)
        self.assertEqual(y["expenses"], 30000.0)
        self.assertEqual(y["withdrawals"]["tfsa"], 10604.83)
        self.assertEqual(y["shortfall"], 0.0)
        self.assertEqual(y["balances"]["tfsa"], 93864.93)
        self.assertEqual(y["netWorth"], 93864.93)
        self.assertEqual(y["tfsaRoom"], 126604.83)
        self.assertEqual(y["rrspRoom"], 0.0)

    def test_year_two_uses_indexed_tables(self):
        y = self.years[1]
        self.assertEqual(y["age"], 41)
        self.assertEqual(y["tax"]["federal"], 450.65)
        self.assertEqual(y["tax"]["provincial"], 341.59)
        self.assertEqual(y["tax"]["total"], 522.44)
        self.assertEqual(y["withdrawals"]["tfsa"], 10522.44)
        self.assertEqual(y["balances"]["tfsa"], 87509.61)
        self.assertEqual(y["netWorth"], 87509.61)
        self.assertEqual(y["tfsaRoom"], 144127.27)

    def test_summary(self):
        plan, scenario = load_workspace(build())
        s = simulate(plan, scenario).summary
        self.assertTrue(s["success"])
        self.assertEqual(s["finalNetWorth"], 87509.61)
        self.assertNotIn("failureAge", s)

    def test_tax_minimizing_requires_planned_draws(self):
        ws = build()
        ws["baseScenario"] = {"withdrawalStrategy": "tax-minimizing"}
        plan, scenario = load_workspace(ws)
        with self.assertRaises(ValueError):
            simulate(plan, scenario)
        simulate(plan, scenario, planned_draws={})  # an explicit (even empty) schedule is accepted


if __name__ == "__main__":
    unittest.main()
