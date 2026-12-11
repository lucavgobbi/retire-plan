import copy
import json
import os
import unittest

from validator.tables import indexed, load_tables

DATA = os.path.join(os.path.dirname(__file__), "..", "..", "..", "packages", "engine", "data")


class LoadTests(unittest.TestCase):
    def setUp(self):
        self.tables = load_tables()

    def test_default_load_and_pinned_values(self):
        t = self.tables
        self.assertEqual(t["year"], 2026)
        self.assertEqual(t["province"], "ON")
        self.assertEqual(t["federal"]["basicPersonalAmount"], 16452)
        self.assertEqual(t["ontario"]["basicPersonalAmount"], 12989)

    def test_explicit_path(self):
        path = os.path.join(os.environ.get("VALIDATOR_DATA_DIR") or DATA, "tax", "ca-2026.json")
        explicit = dict(self.tables)
        explicit.pop("payrollCeilings")  # merged from cpp-oas.json only on the default load
        self.assertEqual(load_tables(path), explicit)

    def test_official_2026_maximums_from_table_rates(self):
        # Official CRA 2026 maximum employee contributions (T4032-ON):
        # CPP base 4.95% on (74,600 - 3,500) = 71,100*0.0495 = 3,519.45
        # first additional 1% on 71,100 = 711.00 ; CPP2 4% on (85,000 - 74,600) = 10,400*0.04 = 416.00
        # EI 1.63% on 68,900 = 1,123.07
        # D3: ceilings and rates live only in cpp-oas.json year maps (merged under payrollCeilings)
        p, c = self.tables["payroll"], self.tables["payrollCeilings"]
        for k in ("cppFirstCeiling", "cppSecondCeiling", "eiInsurableCeiling", "cppBaseRate", "cppAdditionalRate", "eiRate"):
            self.assertNotIn(k, p)
        ybe, ympe, yampe = p["cppBasicExemption"], c["ympe"][2026], c["yampe"][2026]
        self.assertAlmostEqual((ympe - ybe) * c["cppBaseRate"][2026], 3519.45, places=6)
        self.assertAlmostEqual((ympe - ybe) * c["cppFirstAdditionalRate"][2026], 711.00, places=6)
        self.assertAlmostEqual((yampe - ympe) * p["cpp2Rate"], 416.00, places=6)
        self.assertAlmostEqual(c["eiMie"][2026] * c["eiRate"][2026], 1123.07, places=6)

    def test_official_2026_published_limits(self):
        t = self.tables
        self.assertEqual(t["tfsa"]["annualLimit"], 7000)
        self.assertEqual(t["rrsp"]["annualLimit"], 33810)
        self.assertEqual(t["oas"]["clawbackThreshold"], 95323)
        # ESDC Oct-Dec 2026 (latest published): GIS single max $1,138.90/month, OAS 65-74 $762.50, OAS 75+ $838.75; x12
        self.assertAlmostEqual(t["gis"]["annualMaxSingle"], 1138.90 * 12, places=6)
        self.assertAlmostEqual(t["oas"]["annualMax"], 762.50 * 12, places=6)
        self.assertAlmostEqual(t["oas"]["annualMax75Plus"], 838.75 * 12, places=6)
        self.assertAlmostEqual(t["oas"]["age75Uplift"], 0.10, places=9)
        # GIS top-up: (10,496 top-up cut-off - 2,000 exemption) / 48 = 177.00/month
        top = t["gis"]["topUp"]
        self.assertAlmostEqual(top["annualMax"], (10496 - 2000) / 48 * 12, places=6)
        self.assertEqual(top["incomeExemption"], 2000)
        self.assertEqual(top["reductionRate"], 0.25)
        # RRIF conversion bounds and the pre-71 base of the 1/(90 - age) factor
        self.assertEqual(t["rrif"]["preAge71Base"], 90)
        self.assertEqual(t["rrif"]["defaultConversionAge"], 71)
        self.assertEqual((t["rrif"]["minimumConversionAge"], t["rrif"]["maximumConversionAge"]), (55, 71))

    def test_payroll_ceilings_match_cpp_oas_file(self):
        with open(os.path.join(DATA, "benefits", "cpp-oas.json"), encoding="utf-8") as fh:
            b = json.load(fh)
        p, c = self.tables["payroll"], self.tables["payrollCeilings"]
        self.assertEqual(b["ybe"], p["cppBasicExemption"])
        for k, name in (("ympe", "ympe"), ("yampe", "yampe"), ("eiMie", "eiMie"), ("cppBaseRate", "cppBaseRate"),
                        ("cppFirstAdditionalRate", "cppFirstAdditionalRate"), ("eiRate", "eiRate")):
            self.assertEqual(b[k]["2026"], c[name][2026])
        self.assertEqual(b["oasRecoveryThreshold"]["amount"], self.tables["oas"]["clawbackThreshold"])


class CeilingTests(unittest.TestCase):
    def test_published_year_then_hold_flat_and_first_entry_before(self):
        from validator.tables import ceiling_for_year

        c = load_tables()["payrollCeilings"]
        self.assertEqual(ceiling_for_year(c["ympe"], 2026), 74600)
        self.assertEqual(ceiling_for_year(c["ympe"], 2027), 76700)
        self.assertEqual(ceiling_for_year(c["ympe"], 2045), 76700)
        self.assertEqual(ceiling_for_year(c["yampe"], 2020), 73200)  # before the first published entry (2024)
        self.assertEqual(ceiling_for_year(c["eiMie"], 2027), 70800)
        self.assertEqual(ceiling_for_year(c["eiMie"], 2040), 70800)
        # CPP Act s.18.1: YAMPE = 1.14 x YMPE rounded down to a multiple of $100 : 1.14 * 76,700 = 87,438 -> 87,400
        self.assertEqual(int(1.14 * 76700 // 100 * 100), ceiling_for_year(c["yampe"], 2027))
        self.assertEqual(ceiling_for_year(c["cppBaseRate"], 2027), 0.0475)
        self.assertEqual(ceiling_for_year(c["cppFirstAdditionalRate"], 2027), 0.01)
        self.assertEqual(ceiling_for_year(c["eiRate"], 2027), 0.0164)
        self.assertEqual(ceiling_for_year(c["eiRate"], 2050), 0.0164)


class IndexedTests(unittest.TestCase):
    def setUp(self):
        self.tables = load_tables()

    def test_base_year_is_identity(self):
        t = indexed(self.tables, 2026)
        self.assertEqual(t.years_indexed, 0)
        self.assertEqual(t.fed_brackets[1], (58523.0, 0.205))
        self.assertEqual(t.fed_bpa, 16452)
        self.assertEqual(t.fed_age_amount, 9208)
        self.assertEqual(t.fed_age_threshold, 46432)
        self.assertEqual(t.fed_employment_amount, 1501)
        self.assertEqual(t.fed_pension_amount, 2000)
        self.assertEqual(t.on_bpa, 12989)
        self.assertEqual(t.on_surtax, ((0.2, 5818.0), (0.36, 7446.0)))
        self.assertEqual(t.oas_clawback_threshold, 95323)
        self.assertEqual(t.fed_lowest_rate, 0.14)
        self.assertEqual(t.on_lowest_rate, 0.0505)

    def test_earlier_year_clamps_to_zero_indexation(self):
        self.assertEqual(indexed(self.tables, 2010), indexed(self.tables, 2026).__class__(
            **{**indexed(self.tables, 2026).__dict__, "calendar_year": 2010}))

    def test_five_years_after_table_year(self):
        # n = 2031 - 2026 = 5.  Federal factor 1.02^5: 1.0404 (^2), 1.08243216 (^4), 1.1040808032 (^5)
        # Ontario factor 1.019^5: 1.038361 (^2), 1.058089859 (^3), 1.078193566321 (^4), 1.098679244081 (^5)
        t = indexed(self.tables, 2031)
        self.assertEqual(t.years_indexed, 5)
        ff, of = 1.1040808032, 1.0986792441
        d = 0.01
        # federal BPA 16452*1.1040808032 = 18164.34
        self.assertAlmostEqual(t.fed_bpa, 16452 * ff, delta=d)
        self.assertAlmostEqual(t.fed_bpa, 18164.34, delta=d)
        # first bracket top 58523*1.1040808032 = 58,523 + 6,091.12 = 64,614.12
        # second 117045*1.1040808032 = 117,045 + 12,182.14 = 129,227.14
        self.assertAlmostEqual(t.fed_brackets[1][0], 64614.12, delta=0.01)
        self.assertAlmostEqual(t.fed_brackets[2][0], 129227.14, delta=0.01)
        self.assertEqual(t.fed_brackets[0][0], 0.0)
        # rates are never indexed
        self.assertEqual([r for _, r in t.fed_brackets], [0.14, 0.205, 0.26, 0.29, 0.33])
        # age amount 9208*ff = 10166.4 ; threshold 46432*ff = 51264.9 ; employment 1501*ff = 1657.2
        self.assertAlmostEqual(t.fed_age_amount, 9208 * ff, delta=d)
        self.assertAlmostEqual(t.fed_age_threshold, 46432 * ff, delta=d)
        self.assertAlmostEqual(t.fed_employment_amount, 1501 * ff, delta=d)
        self.assertEqual(t.fed_age_reduction_rate, 0.15)
        # pension amount is NOT indexed
        self.assertEqual(t.fed_pension_amount, 2000)
        # Ontario BPA 12989*1.0986792441 = 14270.74 ; first bracket top 53891*of = 59208.9
        self.assertAlmostEqual(t.on_bpa, 14270.74, delta=d)
        self.assertAlmostEqual(t.on_brackets[1][0], 53891 * of, delta=d)
        # the 150,000 / 220,000 Ontario thresholds are NOT indexed (T4127 2027 chart; SPEC §2.2)
        self.assertEqual(t.on_brackets[3][0], 150000)
        self.assertEqual(t.on_brackets[4][0], 220000)
        # surtax thresholds 5818*of = 6392.1 ; 7446*of = 8180.7
        self.assertAlmostEqual(t.on_surtax[0][1], 5818 * of, delta=d)
        self.assertAlmostEqual(t.on_surtax[1][1], 7446 * of, delta=d)
        self.assertEqual([r for r, _ in t.on_surtax], [0.2, 0.36])
        # OAS threshold 95323*ff = 105244.3 (federal factor chosen; SPEC-AMBIGUITY)
        self.assertAlmostEqual(t.oas_clawback_threshold, 95323 * ff, delta=d)
        self.assertAlmostEqual(t.oas_clawback_threshold, 105244.3, delta=0.1)
        self.assertEqual(t.oas_recovery_rate, 0.15)
        # federal BPA minimum 14,829*ff ; bracket starts used by the phase-down are the indexed 29% / 33% starts
        self.assertAlmostEqual(t.fed_bpa_min, 14829 * ff, delta=d)
        self.assertAlmostEqual(t.fed_brackets[3][0], 181440 * ff, delta=d)
        self.assertAlmostEqual(t.fed_brackets[4][0], 258482 * ff, delta=d)
        # Ontario age amount 6,342*of, threshold 47,210*of, pension amount 1,796*of, tax-reduction basic 300*of
        self.assertAlmostEqual(t.on_age_amount, 6342 * of, delta=d)
        self.assertAlmostEqual(t.on_age_threshold, 47210 * of, delta=d)
        self.assertAlmostEqual(t.on_pension_amount, 1796 * of, delta=d)
        self.assertAlmostEqual(t.on_reduction_amount, 300 * of, delta=d)
        # LIFT parameters and health premium bands are not indexed
        self.assertEqual((t.on_lift_max, t.on_lift_threshold), (875, 32500))
        self.assertEqual(t.on_ohp_bands[0], (20000, 0, 0.06, 300))

    def test_one_year_after(self):
        # n=1: BPA 16452*1.02 = 16781.04 ; ON BPA 12989*1.019 = 13235.791
        t = indexed(self.tables, 2027)
        self.assertAlmostEqual(t.fed_bpa, 16781.04, places=6)
        self.assertAlmostEqual(t.on_bpa, 13235.791, places=6)

    def test_does_not_mutate_input(self):
        before = copy.deepcopy(self.tables)
        indexed(self.tables, 2040)
        self.assertEqual(before, self.tables)


if __name__ == "__main__":
    unittest.main()
