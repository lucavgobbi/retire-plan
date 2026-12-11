"""Fix round 1 (plan v5): D1 incremental wage tax, D2 marginal-rate pension share, D3 payroll data source, D4 clamp.

Expected values are re-derived here from the table data and the SPEC formulas (independent of validator.simulate).
"""

import copy
import json
import os
import unittest

from validator.load import load_workspace
from validator.payroll import compute_payroll
from validator.simulate import simulate
from validator.tables import _clamp_non_decreasing, indexed, load_tables
from validator.tax import TaxInputs, compute_tax, marginal_rate, progressive_tax

try:
    from test_v5_rules import RRSP, build, exp, inc, run  # python3 -m unittest discover -s tests
except ImportError:
    from .test_v5_rules import RRSP, build, exp, inc, run

T = load_tables()
T26 = indexed(T, 2026)


def tax_in(**kw):
    base = dict(employment=0.0, other_income=0.0, rrsp_withdrawals=0.0, net_capital_gains=0.0, rrsp_deductions=0.0,
                enhanced_cpp=0.0, oas_received=0.0, base_cpp_credit=0.0, ei_credit=0.0, pension_eligible=0.0, age=40)
    base.update(kw)
    return TaxInputs(**base)


class D4ClampTests(unittest.TestCase):
    def test_helper_makes_thresholds_non_decreasing_in_order(self):
        b = ((0.0, 0.1), (50.0, 0.2), (120.0, 0.3), (100.0, 0.4), (90.0, 0.5))
        self.assertEqual(_clamp_non_decreasing(b), ((0.0, 0.1), (50.0, 0.2), (120.0, 0.3), (120.0, 0.4), (120.0, 0.5)))

    def test_ontario_n18_collision_2044(self):
        # 107,785 x 1.019^18 = 151,249 passes the fixed 150,000: the 11.16% band ends where it starts (zero width)
        t = indexed(T, 2044)
        th = [b[0] for b in t.on_brackets]
        self.assertEqual(t.years_indexed, 18)
        self.assertAlmostEqual(th[2], 107785 * 1.019**18, places=6)
        self.assertEqual(th[3], th[2])
        self.assertEqual(th[4], 220000)
        self.assertEqual(th, sorted(th))
        # TI 160,000: bands 0-53,891i at 5.05%, to 107,785i at 9.15%, to 151,249 at 11.16%, 151,249-160,000 at 13.16%?
        # the 12.16% row collapsed (zero width), so the amount above the clamped 151,249 is taxed at 12.16%
        a, b = 53891 * 1.019**18, 107785 * 1.019**18
        expected = a * 0.0505 + (b - a) * 0.0915 + (th[2] - b) * 0.1116 + (160000 - th[3]) * 0.1216
        self.assertAlmostEqual(progressive_tax(160000, t.on_brackets), expected, places=6)

    def test_ontario_n40_second_collision_2066(self):
        # 107,785 x 1.019^40 = 228,837 passes both fixed thresholds: 150,000 and 220,000 effectively rise to it
        t = indexed(T, 2066)
        th = [b[0] for b in t.on_brackets]
        self.assertEqual(t.years_indexed, 40)
        self.assertAlmostEqual(th[2], 107785 * 1.019**40, places=6)
        self.assertEqual(th[3], th[2])
        self.assertEqual(th[4], th[2])
        self.assertEqual(th, sorted(th))
        # everything above the (clamped) 228,837 is taxed at the top 13.16%
        top = progressive_tax(300000, t.on_brackets) - progressive_tax(250000, t.on_brackets)
        self.assertAlmostEqual(top, 50000 * 0.1316, places=6)

    def test_tax_never_decreases_with_income_after_collision(self):
        for year in (2044, 2066):
            t = indexed(T, year)
            prev = 0.0
            for ti in range(0, 600001, 5000):
                cur = progressive_tax(float(ti), t.on_brackets)
                self.assertGreaterEqual(cur, prev)
                prev = cur

    def test_federal_table_is_clamped_too_and_unchanged_when_ascending(self):
        t = indexed(T, 2066)
        th = [b[0] for b in t.fed_brackets]
        self.assertEqual(th, sorted(th))
        self.assertAlmostEqual(th[1], 58523 * 1.02**40, places=6)

    def test_before_collision_nothing_changes(self):
        t = indexed(T, 2043)  # n = 17: 107,785 x 1.019^17 = 148,447 < 150,000
        self.assertAlmostEqual(t.on_brackets[2][0], 107785 * 1.019**17, places=6)
        self.assertEqual(t.on_brackets[3][0], 150000)


class D3PayrollSourceTests(unittest.TestCase):
    def test_ca2026_payroll_block_has_no_ceilings_or_rates(self):
        with open(os.path.join(os.path.dirname(__file__), "..", "..", "..", "packages", "engine", "data", "tax",
                               "ca-2026.json"), encoding="utf-8") as fh:
            raw = json.load(fh)
        for k in ("cppFirstCeiling", "cppSecondCeiling", "eiInsurableCeiling", "cppBaseRate", "cppAdditionalRate", "eiRate"):
            self.assertNotIn(k, raw["payroll"])
        self.assertIn("cpp2Rate", raw["payroll"])

    def test_loader_merges_year_maps_from_cpp_oas(self):
        c = T["payrollCeilings"]
        self.assertEqual((c["ympe"][2027], c["yampe"][2027], c["eiMie"][2027]), (76700, 87400, 70800))
        self.assertEqual((c["cppBaseRate"][2026], c["eiRate"][2027]), (0.0495, 0.0164))

    def test_payroll_without_year_or_year_maps_fails_loudly(self):
        with self.assertRaises(ValueError):
            compute_payroll(50000, 40, True, True, False, 0.0, T)
        no_maps = {k: v for k, v in T.items() if k != "payrollCeilings"}
        with self.assertRaises(ValueError):
            compute_payroll(50000, 40, True, True, False, 0.0, no_maps, 2026)

    def test_payroll_2027_values_from_year_maps(self):
        # CRA 2027: CPP base 4.75% x (73,200 = 76,700 - 3,500) = 3,477.00 ; EI 1.64% x 70,800 = 1,161.12
        r = compute_payroll(100000, 40, True, True, False, 0.0, T, 2027)
        self.assertEqual((r.cpp_base, r.ei), (3477.00, 1161.12))


class D2MarginalShareTests(unittest.TestCase):
    def mk(self, **kw):
        return tax_in(other_income=60000, oas_received=8800.0, age=66, rrsp_withdrawals=480.0, pension_eligible=480.0, **kw)

    def test_share_one_adds_pension_credit_below_the_cap(self):
        # P = 480 + 100 stays below the $2,000 federal and $1,796 Ontario caps: the extra dollar earns the credit,
        # lowering the slope by 0.14 (federal lowest rate) + 0.0505 (Ontario lowest rate)
        i = self.mk()
        m0 = marginal_rate(i, T26, 0.0)
        m1 = marginal_rate(i, T26, 1.0)
        mh = marginal_rate(i, T26, 0.5)
        self.assertAlmostEqual(m0 - m1, 0.14 + 0.0505, places=6)
        self.assertAlmostEqual(m0 - mh, (0.14 + 0.0505) / 2, places=6)

    def test_share_has_no_effect_once_p_exceeds_both_caps(self):
        i = tax_in(other_income=60000, oas_received=8800.0, age=66, rrsp_withdrawals=3000.0, pension_eligible=3000.0)
        self.assertEqual(marginal_rate(i, T26, 1.0), marginal_rate(i, T26, 0.0))

    def test_no_effect_under_65(self):
        i = tax_in(other_income=60000, age=64, rrsp_withdrawals=480.0, pension_eligible=0.0)
        self.assertEqual(marginal_rate(i, T26, 1.0), marginal_rate(i, T26, 0.0))

    def test_year_loop_passes_converted_share(self):
        # age 66, one RRSP converted at 55 with 12,000: minimum = 12,000/(90-65) = 480 = P. Slope hand-derived:
        # federal 0.205 - 0.14 (pension credit) + 0.15x0.14 (federal age credit phase-out) = 0.086 ;
        # Ontario 0.0915 - 0.0505 + 0.15x0.0505 (age credit phase-out) = 0.048575 ; total 0.134575 (premium capped)
        ws = build(birth=1960, age=66, end=66, accounts=[{"id": "r", "type": "rrsp", "balance": 12000, "rrifConversionAge": 55},
                                                          {"id": "t", "type": "tfsa", "balance": 40000}],
                   incomes=[inc("cpp", 12000, 66), inc("oas", 8800, 66), inc("other", 40000, 66)],
                   expenses=[exp(52000)])
        # inc(kind, amount, start): swap to the helper's signature
        ws["plans"][0]["plan"]["incomes"] = [inc("cpp", 12000, 66), inc("oas", 8800, 66), inc("other", 40000, 66)]
        rows, _ = run(ws)
        self.assertEqual(rows[0]["withdrawals"]["rrsp"], 480.0)
        self.assertEqual(rows[0]["tax"]["marginalRate"], 0.134575)


class D1WageTaxTests(unittest.TestCase):
    def setUp(self):
        # salary 40,000 + other income 60,000, payroll on, personal fixed deposit 38,000, opening limit 50,000 (2026)
        self.ws = build(birth=1981, age=45, end=45, limit=50000, accounts=[RRSP],
                        incomes=[inc("employment", 40000, 45, employmentContribution={
                            "accountId": "r", "personal": {"mode": "fixed", "value": 38000},
                            "company": {"mode": "fixed", "value": 0}}),
                                 inc("other", 60000, 45)],
                        expenses=[exp(65000, 45)],
                        base={"payroll": {"cpp": True, "ei": True, "cppOptOut65to69": False}})

    def net_wages(self, personal):
        it = indexed(T, 2026)
        pr = compute_payroll(40000, 45, True, True, False, 0.0, T, 2026)
        with_w = compute_tax(tax_in(employment=40000.0, other_income=60000.0, rrsp_deductions=personal,
                                    enhanced_cpp=pr.enhanced_cpp_deduction, base_cpp_credit=pr.cpp_base,
                                    ei_credit=pr.ei - pr.ei_refund, age=45), it).total
        without = compute_tax(tax_in(other_income=60000.0, age=45), it).total
        return 40000 - pr.net_cost - max(0.0, with_w - without), with_w

    def test_personal_deposit_is_the_largest_cent_amount_within_incremental_net_wages(self):
        rows, res = run(self.ws)
        dep = rows[0]["contributions"]["rrsp"]
        self.assertLess(dep, 38000)  # net wages bind
        self.assertLessEqual(dep, self.net_wages(dep)[0] + 1e-8)
        nxt = round(dep + 0.01, 2)
        self.assertGreater(nxt, self.net_wages(nxt)[0] + 1e-8)
        self.assertEqual(res.warnings, [])

    def test_incremental_rule_allows_more_than_the_old_total_tax_rule(self):
        # the old rule subtracted the household's whole tax, including the tax on the 60,000 of other income
        rows, _ = run(self.ws)
        dep = rows[0]["contributions"]["rrsp"]
        pr = compute_payroll(40000, 45, True, True, False, 0.0, T, 2026)
        total_tax = self.net_wages(dep)[1]
        old_bound = 40000 - pr.net_cost - total_tax
        self.assertGreater(dep, old_bound + 1000)

    def test_without_other_income_wage_tax_equals_total_tax(self):
        ws = copy.deepcopy(self.ws)
        ws["plans"][0]["plan"]["incomes"] = ws["plans"][0]["plan"]["incomes"][:1]
        ws["plans"][0]["plan"]["expenses"] = [exp(10000, 45)]
        plan, sc = load_workspace(ws)
        res = simulate(plan, sc)
        dep = year = res.years[0].contributions["rrsp"]
        pr = compute_payroll(40000, 45, True, True, False, 0.0, T, 2026)
        it = indexed(T, 2026)
        tax = compute_tax(tax_in(employment=40000.0, rrsp_deductions=dep, enhanced_cpp=pr.enhanced_cpp_deduction,
                                 base_cpp_credit=pr.cpp_base, ei_credit=pr.ei - pr.ei_refund, age=45), it).total
        self.assertLessEqual(dep, 40000 - pr.net_cost - tax + 1e-8)
        self.assertGreater(dep + 0.01, 40000 - pr.net_cost - tax - 1e-8 - 0.02)


if __name__ == "__main__":
    unittest.main()
