import copy
import unittest

from validator.benefits import counted_employment, gis, gis_income_proxy, oas_for_age, rrif_factor, rrif_minimum
from validator.tables import load_tables

T = load_tables()


class OasTests(unittest.TestCase):
    def test_uplift_at_75_plus(self):
        # ESDC Oct-Dec 2026: OAS 65-74 $762.50/month, 75+ $838.75/month; 838.75 / 762.50 = 1.10
        base = 762.50 * 12
        self.assertAlmostEqual(oas_for_age(75, base, T), 838.75 * 12, places=6)
        self.assertEqual(oas_for_age(74, base, T), base)
        self.assertEqual(oas_for_age(90, base, T), 10065.0)
        self.assertEqual(oas_for_age(65, base, T), base)

    def test_uplift_rounds_to_cents(self):
        # 8,000.05 * 1.10 = 8,800.055 -> half-up cents
        self.assertAlmostEqual(oas_for_age(80, 8000.05, T), 8800.06, places=9)


class GisTests(unittest.TestCase):
    def test_official_numbers(self):
        # Oct-Dec 2026 single maximum $1,138.90/month incl. top-up: 13,666.80/yr. Top-up derived from the
        # published top-up cut-off $10,496: (10,496 - 2,000) / 48 = 177.00/month = 2,124.00/yr (OAS Act s.12.1).
        self.assertAlmostEqual(gis(0, T), 13666.80, places=6)
        # I = 2,000 (top-up exemption): base 11,542.80 - 1,000 = 10,542.80 ; top-up 2,124 -> 12,666.80
        self.assertAlmostEqual(gis(2000, T), 12666.80, places=6)
        # I = 10,496: base 11,542.80 - 5,248 = 6,294.80 ; top-up 2,124 - 0.25*8,496 = 0
        self.assertAlmostEqual(gis(10496, T), 6294.80, places=6)
        # I = 12,000: base 5,542.80 ; top-up 0
        self.assertAlmostEqual(gis(12000, T), 5542.80, places=6)
        # zero at I = 11,542.80 / 0.5 = 23,085.60 (published cut-off $23,112; captain amendment A3: not rescaled)
        self.assertAlmostEqual(gis(23085.60, T), 0.0, places=6)
        self.assertEqual(gis(30000, T), 0.0)

    def test_top_up_reaches_zero_at_the_published_cutoff(self):
        # top-up = 2,124 - 0.25*(I - 2,000) = 0 at I = 2,000 + 8,496 = 10,496
        g0, g1 = gis(10495.99, T), gis(10496, T)
        self.assertAlmostEqual(g0 - g1, 0.5 * 0.01 + 0.25 * 0.01, places=6)

    def test_negative_proxy_treated_as_zero(self):
        self.assertAlmostEqual(gis(-5000, T), 13666.80, places=6)

    def test_income_proxy_all_terms(self):
        # cpp 10,000 + prev RRSP 2,000 + other 500 + prev gains 300 + prev cash interest 200
        # + counted employment: En = 12,000 - 900 = 11,100 -> 0.5*(11,100 - 5,000) = 3,050  -> 16,050 ; prev TFSA ignored
        p = gis_income_proxy(
            cpp=10000, prev_rrsp_withdrawals=2000, other_income=500, prev_taxable_gains=300,
            prev_cash_interest=200, employment=12000, payroll_net_cost=900, tables=T,
            prev_tfsa_withdrawals=3000,
        )
        self.assertAlmostEqual(p, 16050.0, places=6)
        # gis = base 11,542.80 - 8,025 = 3,517.80 ; top-up 0 -> 3,517.80
        self.assertAlmostEqual(gis(p, T), 3517.80, places=6)

    def test_employment_exemption_bands(self):
        # OAS Act s.2 "income" (b.1): first $5,000 exempt, 50% of $5,000-$15,000 exempt.
        kw = dict(payroll_net_cost=0, tables=T)
        self.assertEqual(counted_employment(5000, **kw), 0.0)
        self.assertEqual(counted_employment(5001, **kw), 0.5)
        self.assertEqual(counted_employment(10000, **kw), 2500.0)
        self.assertEqual(counted_employment(15000, **kw), 5000.0)  # 0.5 * 10,000
        self.assertEqual(counted_employment(20000, **kw), 10000.0)  # 20,000 - 10,000 exempt
        self.assertEqual(counted_employment(30000, **kw), 20000.0)
        # net of payroll cost: 15,600 - 600 = 15,000
        self.assertEqual(counted_employment(15600, payroll_net_cost=600, tables=T), 5000.0)
        self.assertEqual(counted_employment(5500, payroll_net_cost=600, tables=T), 0.0)

    def test_employment_only_example(self):
        # employment 15,000 only -> counted 5,000 -> GIS 13,666.80 - 0.5*5,000 - 0.25*(5,000 - 2,000) = 10,416.80
        p = gis_income_proxy(cpp=0, prev_rrsp_withdrawals=0, other_income=0, prev_taxable_gains=0,
                             prev_cash_interest=0, employment=15000, payroll_net_cost=0, tables=T)
        self.assertEqual(p, 5000.0)
        self.assertAlmostEqual(gis(p, T), 10416.80, places=6)


class RrifTests(unittest.TestCase):
    def test_pre_71_factor_is_one_over_90_minus_age(self):
        # IC78-18R7 para 14: 1/(90 - age) for age 70 or younger: 55 -> 1/35, 65 -> 0.04, 70 -> 0.05
        self.assertAlmostEqual(rrif_factor(55, T), 1 / 35, places=12)
        self.assertAlmostEqual(rrif_factor(65, T), 0.04, places=12)
        self.assertAlmostEqual(rrif_factor(70, T), 0.05, places=12)
        self.assertAlmostEqual(rrif_minimum(200000, 65, T), 8000.0, places=6)

    def test_table_factors(self):
        # 71: 100,000*0.0528 = 5,280 ; 80: 250,000*0.0682 = 17,050 ; 94: 100,000*0.1879 = 18,790
        self.assertAlmostEqual(rrif_minimum(100000, 71, T), 5280.0, places=6)
        self.assertAlmostEqual(rrif_minimum(250000, 80, T), 17050.0, places=6)
        self.assertAlmostEqual(rrif_minimum(100000, 94, T), 18790.0, places=6)

    def test_age_95_and_later_use_20_percent(self):
        for age in (95, 100, 120):
            self.assertAlmostEqual(rrif_minimum(80000, age, T), 16000.0, places=6)

    def test_zero_or_negative_opening(self):
        self.assertEqual(rrif_minimum(0.0, 75, T), 0.0)
        self.assertEqual(rrif_minimum(-10.0, 75, T), 0.0)

    def test_cap_at_opening_balance(self):
        t = copy.deepcopy(T)
        t["rrif"]["minimumFactors"] = [{"age": 71, "factor": 1.5}]
        self.assertEqual(rrif_minimum(1000.0, 71, t), 1000.0)
        self.assertEqual(rrif_minimum(1000.0, 90, t), 1000.0)

    def test_all_71_to_95_factors_covered(self):
        for f in T["rrif"]["minimumFactors"]:
            self.assertAlmostEqual(rrif_minimum(10000, f["age"], T), 10000 * f["factor"], places=9)


if __name__ == "__main__":
    unittest.main()
