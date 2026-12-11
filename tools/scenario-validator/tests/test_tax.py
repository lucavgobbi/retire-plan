import unittest

from validator.tables import indexed, load_tables
from validator.tax import TaxInputs, compute_tax, marginal_rate, progressive_tax, taxable_income

T = load_tables()
T26 = indexed(T, 2026)

# Constants used throughout (2026, n = 0):
#   fed credit base for an employee with E >= 1501: 16,452 + 1,501 = 17,953 -> credit 17,953*0.14 = 2,513.42
#   ON credit 12,989*0.0505 = 649.45 + 6.4945 = 655.9445
# Ontario total = basic tax + surtax - tax reduction - LIFT + health premium (SPEC §5.4; T4032-ON 2026, Fall Statement
# 2026). Health premium: 0 to 20,000, 6% to 36,000 (max 300), 6% to 48,000 (max 450), 25% to 72,000 (max 600),
# 25% to 200,000 (max 750), 25% above (max 900).
FED_CREDIT = 2513.42
ON_CREDIT = 655.9445


def mk(**kw) -> TaxInputs:
    base = dict(
        employment=0.0, other_income=0.0, rrsp_withdrawals=0.0, net_capital_gains=0.0,
        rrsp_deductions=0.0, enhanced_cpp=0.0, oas_received=0.0, base_cpp_credit=0.0,
        ei_credit=0.0, pension_eligible=0.0, age=40,
    )
    base.update(kw)
    return TaxInputs(**base)


class TaxableIncomeTests(unittest.TestCase):
    def test_formula(self):
        # 50,000 + 10,000 + 5,000 + 0.5*8,000 - 3,000 - 1,000 = 65,000
        i = mk(employment=50000, other_income=10000, rrsp_withdrawals=5000, net_capital_gains=8000,
               rrsp_deductions=3000, enhanced_cpp=1000)
        self.assertEqual(taxable_income(i), 65000.0)

    def test_negative_gains_do_not_reduce_income(self):
        self.assertEqual(taxable_income(mk(employment=40000, net_capital_gains=-5000)), 40000.0)

    def test_pension_eligible_not_added(self):
        self.assertEqual(taxable_income(mk(rrsp_withdrawals=20000, pension_eligible=20000, age=70)), 20000.0)


class ProgressiveTests(unittest.TestCase):
    def test_zero_and_negative(self):
        self.assertEqual(progressive_tax(0, T26.fed_brackets), 0.0)
        self.assertEqual(progressive_tax(-100, T26.fed_brackets), 0.0)

    def test_exactly_on_threshold(self):
        # 58,523*0.14 = 8,193.22
        self.assertAlmostEqual(progressive_tax(58523, T26.fed_brackets), 8193.22, places=6)


class ComputeTaxTests(unittest.TestCase):
    def check(self, r, fed, prov, surtax, claw, total, reduction=0.0, lift=0.0, ohp=0.0):
        self.assertAlmostEqual(r.federal, fed, places=6)
        self.assertAlmostEqual(r.provincial, prov, places=6)
        self.assertAlmostEqual(r.surtax, surtax, places=6)
        self.assertAlmostEqual(r.oas_clawback, claw, places=6)
        self.assertAlmostEqual(r.on_tax_reduction, reduction, places=6)
        self.assertAlmostEqual(r.on_lift, lift, places=6)
        self.assertAlmostEqual(r.on_health_premium, ohp, places=6)
        self.assertAlmostEqual(r.total, total, places=6)

    def test_ti_zero(self):
        r = compute_tax(mk(), T26)
        self.check(r, 0, 0, 0, 0, 0)
        self.assertEqual(r.taxable_income, 0.0)

    def test_negative_ti_is_zero_tax(self):
        r = compute_tax(mk(employment=1000, rrsp_deductions=5000), T26)
        self.assertEqual(r.taxable_income, -4000.0)
        self.check(r, 0, 0, 0, 0, 0)

    def test_low_income_credits_exceed_tax(self):
        # E = 10,000: fed 1,400 - 2,513.42 < 0 -> 0 ; ON 505 - 655.9445 < 0 -> 0
        self.check(compute_tax(mk(employment=10000), T26), 0, 0, 0, 0, 0)

    def test_ti_20k(self):
        # fed 20,000*0.14 = 2,800 - 2,513.42 = 286.58
        # ON 20,000*0.0505 = 1,010 - 655.9445 = 354.0555 ; no surtax (< 5,818)
        # Ontario tax reduction: 2*300 - 354.0555 = 245.9445 (< tax). LIFT: min(875, 0.0505*20,000 = 1,010) = 875, no
        # income reduction below 32,500, limited to the Ontario tax left 354.0555 - 245.9445 = 108.111.
        # Health premium at TI = 20,000 exactly: 0. Ontario total 0 -> total 286.58
        self.check(compute_tax(mk(employment=20000), T26), 286.58, 354.0555, 0, 0, 286.58,
                   reduction=245.9445, lift=108.111, ohp=0.0)

    def test_ti_60k(self):
        # fed 58,523*0.14 = 8,193.22 ; + (60,000-58,523)=1,477*0.205 = 302.785 -> 8,496.005 - 2,513.42 = 5,982.585
        # ON 53,891*0.0505 = 2,721.4955 ; + 6,109*0.0915 = 558.9735 -> 3,280.469 - 655.9445 = 2,624.5245
        # no tax reduction (2*300 < tax); LIFT: 875 - 0.05*(60,000 - 32,500) < 0 -> 0
        # health premium: min(600, 450 + 0.25*(60,000 - 48,000) = 3,450) = 600
        # total 8,607.1095 + 600 = 9,207.1095
        self.check(compute_tax(mk(employment=60000), T26), 5982.585, 2624.5245, 0, 0, 9207.1095, ohp=600.0)

    def test_ti_100k_surtax_tier1_only(self):
        # fed 8,193.22 + (100,000-58,523)=41,477*0.205 = 8,502.785 -> 16,696.005 - 2,513.42 = 14,182.585
        # ON 2,721.4955 + 46,109*0.0915 = 4,218.9735 -> 6,940.469 - 655.9445 = 6,284.5245
        # surtax 0.2*(6,284.5245 - 5,818) = 93.3049 (6,284 < 7,446: tier 2 not reached)
        # health premium min(750, 600 + 0.25*28,000) = 750
        # total 14,182.585 + 6,284.5245 + 93.3049 + 750 = 21,310.4144
        self.check(compute_tax(mk(employment=100000), T26), 14182.585, 6284.5245, 93.3049, 0, 21310.4144, ohp=750.0)

    def test_ti_120k_both_surtax_tiers(self):
        # fed 8,193.22 + 58,522*0.205 = 11,997.01 + 2,955*0.26 = 768.3 -> 20,958.53 - 2,513.42 = 18,445.11
        # ON 2,721.4955 + 53,894*0.0915 = 4,931.301 + 12,215*0.1116 = 1,363.194 -> 9,015.9905 - 655.9445 = 8,360.046
        # surtax 0.2*(8,360.046-5,818) = 508.4092 ; 0.36*(8,360.046-7,446) = 329.05656 -> 837.46576
        # health premium 750 ; total 18,445.11 + 8,360.046 + 837.46576 + 750 = 28,392.62176
        self.check(compute_tax(mk(employment=120000), T26), 18445.11, 8360.046, 837.46576, 0, 28392.62176, ohp=750.0)

    def test_ti_260k_top_brackets(self):
        # fed 8,193.22 + 11,997.01 + 64,395*0.26 = 16,742.7 + 77,042*0.29 = 22,342.18 + 1,518*0.33 = 500.94
        #   = 59,776.05. TI 260,000 is above the 33% bracket start 258,482, so the federal BPA is at its minimum 14,829
        #   (SPEC §5.3): credit base 14,829 + 1,501 = 16,330 -> 2,286.20 ; fed 57,489.85
        # ON 2,721.4955 + 4,931.301 + 42,215*0.1116 = 4,711.194 + 70,000*0.1216 = 8,512 + 40,000*0.1316 = 5,264
        #   = 26,139.9905 - 655.9445 = 25,484.046
        # surtax 0.2*(25,484.046-5,818) = 3,933.2092 ; 0.36*(25,484.046-7,446) = 6,493.69656 -> 10,426.90576
        # health premium min(900, 750 + 0.25*60,000) = 900
        # total 57,489.85 + 25,484.046 + 10,426.90576 + 900 = 94,300.80176
        self.check(compute_tax(mk(employment=260000), T26), 57489.85, 25484.046, 10426.90576, 0, 94300.80176, ohp=900.0)

    def test_cpp_and_ei_credits_and_enhanced_deduction(self):
        # E = 50,000 with payroll: base CPP 2,301.75, EI 815.00, enhanced CPP deduction 465.00
        # TI = 50,000 - 465 = 49,535
        # fed 49,535*0.14 = 6,934.9 ; credit base 16,452 + 1,501 + 2,301.75 + 815 = 21,069.75 -> *0.14 = 2,949.765
        #   -> 3,985.135
        # ON 49,535*0.0505 = 2,501.5175 ; credit base 12,989 + 2,301.75 + 815 = 16,105.75*0.0505 = 813.340375
        #   -> 1,688.177125
        # LIFT: min(875, 0.0505*50,000) = 875 ; minus 0.05*(49,535 - 32,500 = 17,035) = 851.75 -> 23.25
        # health premium min(600, 450 + 0.25*1,535) = 600
        # total 3,985.135 + 1,688.177125 - 23.25 + 600 = 6,250.062125
        i = mk(employment=50000, enhanced_cpp=465, base_cpp_credit=2301.75, ei_credit=815)
        r = compute_tax(i, T26)
        self.assertEqual(r.taxable_income, 49535.0)
        self.check(r, 3985.135, 1688.177125, 0, 0, 6250.062125, lift=23.25, ohp=600.0)

    def test_employment_amount_limited_by_employment(self):
        # E = 1,000: credit base 16,452 + 1,000 ; TI 40,000 via other income
        # fed 40,000*0.14 = 5,600 - 17,452*0.14 = 2,443.28 -> 3,156.72
        r = compute_tax(mk(employment=1000, other_income=39000), T26)
        self.assertAlmostEqual(r.federal, 3156.72, places=6)

    def test_age_credit_partial_at_66(self):
        # age 66, other income 60,000 (OAS 8,907.72 received; below 95,323 threshold -> no clawback)
        # age amount 9,208 - 0.15*(60,000-46,432) = 9,208 - 2,035.2 = 7,172.8
        # credit base 16,452 + 7,172.8 = 23,624.8 -> *0.14 = 3,307.472 ; fed 8,496.005 - 3,307.472 = 5,188.533
        # ON age amount 6,342 - 0.15*(60,000 - 47,210) = 4,423.5 -> credit base 12,989 + 4,423.5 = 17,412.5*0.0505 = 879.33125
        #   ON = 3,280.469 - 879.33125 = 2,401.13775 ; health premium 600
        # total 5,188.533 + 2,401.13775 + 600 = 8,189.67075
        r = compute_tax(mk(other_income=60000, oas_received=8907.72, age=66), T26)
        self.check(r, 5188.533, 2401.13775, 0, 0, 8189.67075, ohp=600.0)

    def test_age_credit_not_before_65(self):
        r = compute_tax(mk(other_income=60000, age=64), T26)
        # no age amount: fed 8,496.005 - 16,452*0.14 (2,303.28) = 6,192.725
        self.assertAlmostEqual(r.federal, 6192.725, places=6)

    def test_age_65_boundary(self):
        r = compute_tax(mk(other_income=30000, age=65), T26)
        # TI 30,000 < 46,432 threshold -> full age amount 9,208 ; credit base 25,660*0.14 = 3,592.4
        # fed 30,000*0.14 = 4,200 - 3,592.4 = 607.6
        self.assertAlmostEqual(r.federal, 607.6, places=6)

    def test_pension_credit_capped_at_2000(self):
        # age 66: other 40,000 + RRSP/RRIF withdrawals 20,000 (pension eligible) -> TI 60,000
        # as the 60,000 case but + min(2,000, 20,000) = 2,000 in the credit base:
        # credit base 25,624.8 -> 3,587.472 ; fed 8,496.005 - 3,587.472 = 4,908.533
        # ON: age amount 4,423.5 + pension min(1,796, 20,000) = 1,796 -> credit base 12,989 + 4,423.5 + 1,796 = 19,208.5
        #   *0.0505 = 970.02925 ; ON = 3,280.469 - 970.02925 = 2,310.43975 ; health premium 600
        # total 4,908.533 + 2,310.43975 + 600 = 7,818.97275
        r = compute_tax(
            mk(other_income=40000, rrsp_withdrawals=20000, pension_eligible=20000, oas_received=8907.72, age=66), T26)
        self.check(r, 4908.533, 2310.43975, 0, 0, 7818.97275, ohp=600.0)

    def test_pension_credit_below_cap_and_negative_guard(self):
        # pension-eligible 1,200 -> credit 1,200*0.14 = 168 more than with none (TI 40,000, age 66, full age amt)
        a = compute_tax(mk(other_income=40000, age=66), T26)
        b = compute_tax(mk(other_income=40000, age=66, pension_eligible=1200), T26)
        self.assertAlmostEqual(a.federal - b.federal, 168.0, places=6)
        c = compute_tax(mk(other_income=40000, age=66, pension_eligible=-500), T26)
        self.assertAlmostEqual(a.federal, c.federal, places=9)

    def test_oas_clawback_and_age_credit_wiped_at_66(self):
        # age 66, other income 130,000 incl. OAS 8,907.72 received.
        # age amount 9,208 - 0.15*(130,000-46,432) = 9,208 - 12,535.2 -> 0 ; credit base 16,452 -> 2,303.28
        # fed 8,193.22 + 11,997.01 + 12,955*0.26 = 3,368.3 -> 23,558.53 - 2,303.28 = 21,255.25
        # ON 2,721.4955 + 4,931.301 + 22,215*0.1116 = 2,479.194 -> 10,131.9905 - 655.9445 = 9,476.046
        # surtax 0.2*(9,476.046-5,818) = 731.6092 ; 0.36*(9,476.046-7,446) = 730.81656 -> 1,462.42576
        # clawback min(8,907.72, 0.15*(130,000-95,323) = 5,201.55) = 5,201.55
        # ON age amount 6,342 - 0.15*(130,000 - 47,210) < 0 -> 0 as well ; health premium 750
        # total 21,255.25 + 9,476.046 + 1,462.42576 + 5,201.55 + 750 = 38,145.27176
        r = compute_tax(mk(other_income=130000, oas_received=8907.72, age=66), T26)
        self.check(r, 21255.25, 9476.046, 1462.42576, 5201.55, 38145.27176, ohp=750.0)

    def test_clawback_capped_at_oas_received(self):
        # TI 200,000: 0.15*(200,000-95,323) = 15,701.55 > 8,907.72 -> capped
        r = compute_tax(mk(other_income=200000, oas_received=8907.72, age=70), T26)
        self.assertAlmostEqual(r.oas_clawback, 8907.72, places=6)

    def test_no_clawback_without_oas_or_before_65(self):
        self.assertEqual(compute_tax(mk(other_income=200000, oas_received=0, age=70), T26).oas_clawback, 0.0)
        self.assertEqual(compute_tax(mk(other_income=200000, oas_received=8907.72, age=64), T26).oas_clawback, 0.0)

    def test_capital_gains_half_inclusion(self):
        # E 50,000 + gains 20,000 -> TI 60,000 : same as the 60,000 employment case
        r = compute_tax(mk(employment=50000, net_capital_gains=20000), T26)
        self.assertEqual(r.taxable_income, 60000.0)
        self.assertAlmostEqual(r.total, 9207.1095, places=6)  # 8,607.1095 + 600 health premium

    def test_indexed_year_uses_indexed_tables(self):
        # 2027 (n=1): fed BPA 16,781.04, first bracket 58,523*1.02 = 59,693.46, employment amt 1,531.02
        # E = 40,000: fed 40,000*0.14 = 5,600 ; credit (16,781.04+1,531.02)=18,312.06*0.14 = 2,563.6884 -> 3,036.3116
        t27 = indexed(T, 2027)
        r = compute_tax(mk(employment=40000), t27)
        self.assertAlmostEqual(r.federal, 3036.3116, places=6)
        # ON BPA 12,989*1.019 = 13,235.791 ; 40,000*0.0505 = 2,020 - 13,235.791*0.0505 = 668.4074455 -> 1,351.5925545
        self.assertAlmostEqual(r.provincial, 1351.5925545, places=6)


class MarginalRateTests(unittest.TestCase):
    def test_bracket_2(self):
        # TI 60,000 age 40: federal 20.5% + Ontario 9.15% , no surtax -> 0.2965
        self.assertEqual(marginal_rate(mk(employment=60000), T26), 0.2965)

    def test_with_surtax(self):
        # TI 120,000: fed 26% + ON 11.16%*(1 + 0.2 + 0.36) = 0.174096 -> 0.434096
        self.assertEqual(marginal_rate(mk(employment=120000), T26), 0.434096)

    def test_surtax_tier1_only(self):
        # TI 100,000: 20.5% + 9.15%*1.2 = 0.205 + 0.1098 = 0.3148
        self.assertEqual(marginal_rate(mk(employment=100000), T26), 0.3148)

    def test_with_oas_clawback(self):
        # age 66, TI 130,000, pension credit already capped: 0.26 + 0.174096 + 0.15 clawback = 0.584096
        i = mk(other_income=130000, oas_received=8907.72, age=66, pension_eligible=20000)
        self.assertEqual(marginal_rate(i, T26), 0.584096)

    def test_age_credit_reduction_adds_to_marginal(self):
        # age 66, TI 60,000 within both age-credit phase-outs, pension credits capped:
        # federal 0.205 + 0.15*0.14 (age credit lost) = 0.226 ; Ontario 0.0915 + 0.15*0.0505 = 0.099075
        # (the health premium is capped at 600 there) -> 0.325075
        i = mk(other_income=40000, rrsp_withdrawals=20000, pension_eligible=20000, oas_received=8907.72, age=66)
        self.assertEqual(marginal_rate(i, T26), 0.325075)

    def test_extra_withdrawal_is_not_pension_eligible_with_zero_share(self):
        # SPEC §5.7 (D2): the extra $100 raises P by 100 x convertedShare; with share 0 (default) no pension credit is gained:
        # federal 0.205 + 0.021 and Ontario 0.0915 + 0.007575 = 0.325075
        i = mk(other_income=60000, oas_received=8907.72, age=66, pension_eligible=0)
        self.assertEqual(marginal_rate(i, T26), 0.325075)

    def test_health_premium_slope_in_the_25_percent_band(self):
        # TI 48,200 (no employment, age 40): federal 0.14 + Ontario 0.0505 + premium slope 0.25
        # (450 + 0.25*(TI - 48,000) stays below the 600 cap up to TI 48,600) = 0.4405
        self.assertEqual(marginal_rate(mk(other_income=48200), T26), 0.4405)

    def test_lift_phase_out_adds_five_points(self):
        # E 40,000, TI 40,000: federal 0.14 + Ontario 0.0505 + 0.05 (LIFT reduction) = 0.2405 ; premium is capped at 450
        self.assertEqual(marginal_rate(mk(employment=40000), T26), 0.2405)

    def test_ontario_tax_reduction_doubles_the_provincial_slope(self):
        # TI 20,500 (other income): Ontario tax before reduction 20,500*0.0505 - 655.9445 = 379.3 lies between 300 and
        # 600, where reduction = 600 - tax, so Ontario net = 2*tax - 600 -> slope 0.101 ; federal 0.14 ; premium 0.06
        self.assertEqual(marginal_rate(mk(other_income=20500), T26), 0.301)

    def test_crossing_bracket_inside_the_100(self):
        # TI 58,473 -> +100 = 58,573 crosses 58,523: 50 at 14% + 50 at 20.5% federal, ON 5.05%/9.15% not crossed
        # (53,891 < 58,473): ON 9.15%.  fed = (50*0.14 + 50*0.205)/100 = 0.1725 ; + 0.0915 = 0.264
        self.assertEqual(marginal_rate(mk(employment=58473), T26), 0.264)

    def test_zero_income_withdrawal_inside_credits(self):
        # no tax before or after (+100 withdrawal): 0
        self.assertEqual(marginal_rate(mk(), T26), 0.0)


if __name__ == "__main__":
    unittest.main()
