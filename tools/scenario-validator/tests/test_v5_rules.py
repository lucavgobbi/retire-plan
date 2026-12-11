"""Rules added in plan v5 (F1-F12), checked through the year loop with synthetic plans and hand-derived numbers.

Official sources are cited next to each expectation (CRA T4032-ON 2026, ESDC OAS/GIS tables, OAS Act ss.2/12.1,
IC78-18R7, T4037, Folio S1-F3-C2, Interest Act s.6) as listed in docs/assumptions.md and rules-delta.md.
"""

import unittest

from validator.load import load_workspace
from validator.output import year_subset
from validator.payroll import compute_payroll
from validator.simulate import simulate
from validator.tables import indexed, load_tables
from validator.tax import TaxInputs, compute_tax, progressive_tax

T = load_tables()


def build(*, birth=1966, age=60, end=60, accounts=(), incomes=(), expenses=(), assets=(), debts=(), policy=(),
          limit=None, base=None):
    plan = {
        "profile": {"birthYear": birth, "currentAge": age, "province": "ON", "endAge": end},
        "accounts": list(accounts),
        "assets": list(assets),
        "debts": list(debts),
        "incomes": list(incomes),
        "expenses": list(expenses),
        "savingsPolicy": list(policy),
    }
    if limit is not None:
        plan["rrspDeductionLimit"] = limit
    return {
        "schemaVersion": 3,
        "plans": [{"meta": {"id": "p", "name": "x"}, "plan": plan}],
        "scenarios": [],
        "baseScenario": {"retirementAge": 65, **(base or {})},
    }


def run(workspace):
    plan, sc = load_workspace(workspace)
    res = simulate(plan, sc)
    return [year_subset(y) for y in res.years], res


def inc(kind, amount, start, **kw):
    return {"id": f"{kind}-{start}-{amount}", "kind": kind, "annualAmount": amount, "startAge": start, "raiseRate": 0, **kw}


def exp(amount, start=0):
    return {"id": f"e{amount}", "annualAmount": amount, "startAge": start, "inflationRate": 0}


RRSP = {"id": "r", "type": "rrsp", "balance": 100000}


class PayrollYearTests(unittest.TestCase):
    def pay(self, earnings, year):
        return compute_payroll(earnings, 40, True, True, False, 0.0, T, year)

    def test_2027_ceilings_and_rates(self):
        # CRA 2027: YMPE 76,700, YBE 3,500 -> 73,200 band; CPP 4.75% + 1% first additional = 5.75% -> 4,209.00 max
        # (CRA page max contribution 4,209.00); CPP2 4% on (87,400 - 76,700) = 428.00; EI 1.64% on 70,800 = 1,161.12
        r = self.pay(100000, 2027)
        self.assertEqual(r.cpp_base, 3477.00)  # 73,200 * 0.0475
        self.assertEqual(r.cpp_additional, 732.00)
        self.assertEqual(r.cpp2, 428.00)
        self.assertEqual(r.ei, 1161.12)
        self.assertEqual(r.total, 5798.12)
        self.assertEqual(r.enhanced_cpp_deduction, 1160.00)

    def test_2026_values(self):
        # 2026: 71,100 * 0.0495 = 3,519.45 ; 711.00 ; CPP2 416.00 ; EI 68,900 * 0.0163 = 1,123.07
        r = self.pay(100000, 2026)
        self.assertEqual((r.cpp_base, r.cpp_additional, r.cpp2, r.ei), (3519.45, 711.00, 416.00, 1123.07))

    def test_later_years_hold_the_last_published_values(self):
        self.assertEqual(self.pay(100000, 2028).total, self.pay(100000, 2027).total)
        self.assertEqual(self.pay(100000, 2060).total, 5798.12)

    def test_through_the_year_loop(self):
        # born 1986: age 40 = 2026, 41 = 2027, 42 = 2028 (held flat)
        ws = build(birth=1986, age=40, end=42, incomes=[inc("employment", 100000, 40)], expenses=[exp(1000)],
                   base={"payroll": {"cpp": True, "ei": True, "cppOptOut65to69": False}})
        ys, _ = run(ws)
        self.assertEqual([y["payroll"]["total"] for y in ys], [5769.52, 5798.12, 5798.12])


class TaxRuleTests(unittest.TestCase):
    def mk(self, **kw):
        base = dict(employment=0.0, other_income=0.0, rrsp_withdrawals=0.0, net_capital_gains=0.0, rrsp_deductions=0.0,
                    enhanced_cpp=0.0, oas_received=0.0, base_cpp_credit=0.0, ei_credit=0.0, pension_eligible=0.0, age=40)
        base.update(kw)
        return TaxInputs(**base)

    def test_federal_bpa_phase_down_midpoint(self):
        # CRA/ITA s.118(1)(c): BPA falls linearly from 16,452 at 181,440 to 14,829 at 258,482 (2026).
        # TI 219,961 is the midpoint: BPA = 16,452 - 1,623 * 0.5 = 15,640.50 (rules-delta F9 example)
        r = compute_tax(self.mk(other_income=219961), indexed(T, 2026))
        self.assertAlmostEqual(r.fed_bpa, 15640.50, places=6)
        # gross 8,193.22 + 11,997.01 + 16,742.70 + 38,521*0.29 (= 11,171.09) = 48,104.02 ; credit 15,640.5*0.14 = 2,189.67
        self.assertAlmostEqual(r.federal, 45914.35, places=6)

    def test_federal_bpa_is_maximum_below_and_minimum_above(self):
        t = indexed(T, 2026)
        self.assertEqual(compute_tax(self.mk(other_income=181440), t).fed_bpa, 16452)
        self.assertEqual(compute_tax(self.mk(other_income=258482), t).fed_bpa, 14829)
        self.assertEqual(compute_tax(self.mk(other_income=400000), t).fed_bpa, 14829)

    def test_federal_bpa_phase_down_uses_indexed_values(self):
        # 2027 (federal factor 1.02): max 16,781.04, min 15,125.58, start 181,440*1.02 = 185,068.80, end 263,651.64
        t = indexed(T, 2027)
        ti = (185068.80 + 263651.64) / 2
        self.assertAlmostEqual(compute_tax(self.mk(other_income=ti), t).fed_bpa, (16781.04 + 15125.58) / 2, places=6)

    def test_ontario_top_thresholds_are_not_indexed(self):
        # 2036 (n = 10): the 107,785 threshold is indexed to ~130,100 (< 150,000) but 150,000 / 220,000 stay.
        # So the band 150,000 -> 200,000 is taxed at exactly 12.16%.
        t = indexed(T, 2036)
        self.assertEqual((t.on_brackets[3][0], t.on_brackets[4][0]), (150000, 220000))
        self.assertAlmostEqual(progressive_tax(200000, t.on_brackets) - progressive_tax(150000, t.on_brackets), 6080.0, places=6)
        self.assertAlmostEqual(progressive_tax(240000, t.on_brackets) - progressive_tax(220000, t.on_brackets), 2632.0, places=6)

    def test_ontario_health_premium_official_points(self):
        # T4032-ON 2026 premium schedule (rules-delta F4 worked checks)
        for ti, expected in ((20000, 0), (25000, 300), (40000, 450), (60000, 600), (100000, 750), (250000, 900),
                             (30000, 300), (20100, 6)):
            r = compute_tax(self.mk(other_income=ti), indexed(T, 2026))
            self.assertAlmostEqual(r.on_health_premium, expected, places=6, msg=str(ti))

    def test_lift_official_points(self):
        # Fall Statement 2026: 5.05% of employment income to 875, reduced by 5% of net income above 32,500
        t = indexed(T, 2026)
        # employment 30,000, TI 30,000: LIFT 875 (no income reduction below 32,500) limited to the Ontario tax left:
        # 30,000*.0505 - 655.9445 = 859.0555 ; reduction 0 ; so the credit is 859.0555
        self.assertAlmostEqual(compute_tax(self.mk(employment=30000), t).on_lift, 859.0555, places=6)
        # employment 40,000, TI 40,000: 875 - 0.05 * 7,500 = 500
        self.assertAlmostEqual(compute_tax(self.mk(employment=40000), t).on_lift, 500.0, places=6)
        # ends at TI 50,000
        self.assertEqual(compute_tax(self.mk(employment=50000), t).on_lift, 0.0)
        # small employment income: 5.05% of 10,000 = 505 (tax is 0 there, so limited to 0)
        self.assertEqual(compute_tax(self.mk(employment=10000), t).on_lift, 0.0)
        r = compute_tax(self.mk(employment=18000, other_income=0), t)
        # employment 18,000: 0.0505 * 18,000 = 909 -> 875 ; Ontario tax 18,000*.0505 - 655.9445 = 253.0555 ; reduction
        # = min(253.0555, 600 - 253.0555 = 346.9445) = 253.0555 -> nothing left for LIFT
        self.assertAlmostEqual(r.on_tax_reduction, 253.0555, places=6)
        self.assertEqual(r.on_lift, 0.0)

    def test_ontario_age_amount_official_example(self):
        # rules-delta F4: age 70, TI 60,000 -> credit 0.0505 * (6,342 - 0.15 * 12,790) = 223.39
        a = compute_tax(self.mk(other_income=60000, age=70), indexed(T, 2026))
        b = compute_tax(self.mk(other_income=60000, age=64), indexed(T, 2026))
        self.assertAlmostEqual(b.provincial - a.provincial, 0.0505 * 4423.5, places=6)
        self.assertAlmostEqual(0.0505 * 4423.5, 223.39, places=2)

    def test_ontario_pension_amount(self):
        # 5.05% * min(1,796, eligible pension income); federal 14% * min(2,000, ...)
        t = indexed(T, 2026)
        a = compute_tax(self.mk(other_income=40000, age=70), t)
        b = compute_tax(self.mk(other_income=40000, age=70, pension_eligible=1000), t)
        c = compute_tax(self.mk(other_income=40000, age=70, pension_eligible=5000), t)
        self.assertAlmostEqual(a.provincial - b.provincial, 0.0505 * 1000, places=6)
        self.assertAlmostEqual(a.provincial - c.provincial, 0.0505 * 1796, places=6)
        self.assertAlmostEqual(a.federal - c.federal, 0.14 * 2000, places=6)

    def test_ontario_pension_amount_is_indexed(self):
        # 2027: 1,796 * 1.019 = 1,830.124
        t = indexed(T, 2027)
        a = compute_tax(self.mk(other_income=40000, age=70), t)
        c = compute_tax(self.mk(other_income=40000, age=70, pension_eligible=5000), t)
        self.assertAlmostEqual(a.provincial - c.provincial, 0.0505 * 1796 * 1.019, places=6)


class OasGisSimTests(unittest.TestCase):
    def test_oas_raised_ten_percent_at_75(self):
        ws = build(birth=1951, age=74, end=75, incomes=[inc("oas", 8000, 65)], expenses=[exp(1000)])
        ys, _ = run(ws)
        self.assertEqual(ys[0]["income"]["oas"], 8000.0)
        self.assertEqual(ys[1]["income"]["oas"], 8800.0)  # ESDC: 838.75 / 762.50 = 1.10

    def test_gated_oas_gets_no_uplift_or_income(self):
        ws = build(birth=1951, age=75, end=75, incomes=[inc("oas", 8000, 65)], base={"benefits": {"cpp": True, "oas": False, "gis": True}})
        self.assertEqual(run(ws)[0][0]["income"]["oas"], 0.0)

    def test_gis_second_employment_band_and_top_up(self):
        # age 66, OAS 8,000 + employment 12,000 (payroll off): counted employment 0.5*(12,000 - 5,000) = 3,500
        # base 11,542.80 - 1,750 = 9,792.80 ; top-up 2,124 - 0.25*(3,500 - 2,000) = 1,749 -> 11,541.80
        ws = build(birth=1960, age=66, end=66, incomes=[inc("oas", 8000, 65), inc("employment", 12000, 60)], expenses=[exp(1000)])
        self.assertEqual(run(ws)[0][0]["income"]["gis"], 11541.80)


class RrifSimTests(unittest.TestCase):
    def conv65(self, **kw):
        return {**RRSP, "rrifConversionAge": 65, **kw}

    def test_early_conversion_minimum_and_pension_credits(self):
        # age 66 (2026), RRSP converted at the end of age 65: age at Jan 1 = 65 -> factor 1/(90-65) = 0.04 -> 4,000
        # other income 20,000 -> TI 24,000 (spending 10,000 leaves a surplus, no further draw).
        # federal: gross 3,360 ; credit base 16,452 + age 9,208 + pension min(2,000, 4,000) = 27,660*0.14 = 3,872.40 -> 0
        # Ontario: gross 1,212 ; credit base 12,989 + age 6,342 + pension min(1,796, 4,000) = 21,127*0.0505 = 1,066.9135
        #   -> basic 145.0865 ; reduction min(145.0865, 600 - 145.0865) = 145.0865 ; LIFT 0 ; premium 0.06*4,000 = 240
        ws = build(birth=1960, age=66, end=66, accounts=[self.conv65()], incomes=[inc("other", 20000, 60)], expenses=[exp(10000)])
        y = run(ws)[0][0]
        self.assertEqual(y["rrifMinimumWithdrawal"], 4000.0)
        self.assertEqual(y["withdrawals"]["rrsp"], 4000.0)
        self.assertEqual(y["taxableIncome"], 24000.0)
        self.assertEqual(y["tax"]["federal"], 0.0)
        self.assertEqual(y["tax"]["provincial"], 145.09)
        self.assertEqual(y["tax"]["ontarioTaxReduction"], 145.09)
        self.assertEqual(y["tax"]["ontarioHealthPremium"], 240.0)
        self.assertEqual(y["tax"]["total"], 240.0)
        self.assertEqual(y["balances"]["rrsp"], 96000.0)
        self.assertEqual(y["balances"]["cash"], 13760.0)  # 20,000 + 4,000 - 10,000 - 240 swept to idle cash

    def test_no_minimum_in_the_conversion_year_and_none_before(self):
        ws = build(birth=1960, age=64, end=66, accounts=[self.conv65()], incomes=[inc("other", 20000, 60)], expenses=[exp(10000)])
        ys, _ = run(ws)
        self.assertEqual([y["rrifMinimumWithdrawal"] for y in ys], [0.0, 0.0, 4000.0])  # 64, 65 (conversion year), 66

    def test_default_conversion_age_is_71(self):
        ws = build(birth=1960, age=70, end=72, accounts=[RRSP], incomes=[inc("other", 20000, 60)], expenses=[exp(10000)])
        ys, _ = run(ws)
        # 72: opening 100,000 (no growth), age at Jan 1 = 71 -> 0.0528
        self.assertEqual([y["rrifMinimumWithdrawal"] for y in ys], [0.0, 0.0, 5280.0])

    def test_age_65_pension_credit_needs_65(self):
        # converted at 60, age 62: minimum 1/(90-61) of 100,000 but no pension credit before 65
        ws = build(birth=1960, age=62, end=62, accounts=[{**RRSP, "rrifConversionAge": 60}], incomes=[inc("other", 20000, 60)], expenses=[exp(10000)])
        y = run(ws)[0][0]
        self.assertAlmostEqual(y["rrifMinimumWithdrawal"], 100000 / 29, places=2)
        # TI 20,000 + 3,448.28: no age/pension credits -> federal 3,448.28... verify no pension credit: Ontario basic
        ti = 20000 + 100000 / 29
        fed = ti * 0.14 - 16452 * 0.14
        self.assertAlmostEqual(y["tax"]["federal"], round(fed, 2), places=2)

    def test_unconverted_rrsp_draw_carries_no_pension_credit(self):
        # tax-minimizing planned draw of 10,000 at age 66 from an unconverted RRSP: P = 0.
        # TI 30,000: federal credit base 16,452 + 9,208 = 25,660 -> fed 4,200 - 3,592.40 = 607.60
        # Ontario basic 1,515 - 19,331*0.0505 (976.2155) = 538.7845 ; reduction 600 - 538.7845 = 61.2155 ; premium 300
        # total 607.60 + 538.7845 - 61.2155 + 300 = 1,385.169
        ws = build(birth=1960, age=66, end=66, accounts=[RRSP], incomes=[inc("other", 20000, 60)], expenses=[exp(10000)],
                   base={"withdrawalStrategy": "tax-minimizing"})
        plan, sc = load_workspace(ws)
        y = year_subset(simulate(plan, sc, planned_draws={66: 10000.0}).years[0])
        self.assertEqual(y["taxableIncome"], 30000.0)
        self.assertEqual(y["tax"]["federal"], 607.60)
        self.assertEqual(y["tax"]["total"], 1385.17)

    def test_converted_account_takes_no_deposits(self):
        # surplus with an rrsp step but the only RRSP is a RRIF: the step is skipped, the surplus is swept to cash
        ws = build(birth=1960, age=66, end=66, accounts=[self.conv65()], incomes=[inc("other", 20000, 60)],
                   expenses=[exp(10000)], policy=[{"id": "s", "priority": 1, "target": "rrsp"}], limit=50000)
        y = run(ws)[0][0]
        self.assertEqual(y["contributions"]["rrsp"], 0.0)
        self.assertEqual(y["balances"]["rrsp"], 96000.0)

    def test_deposits_go_to_the_unconverted_account_only(self):
        a = {"id": "a", "type": "rrsp", "balance": 100000, "rrifConversionAge": 65}
        b = {"id": "b", "type": "rrsp", "balance": 50000}
        ws = build(birth=1960, age=66, end=66, accounts=[a, b], incomes=[inc("other", 20000, 60)], expenses=[exp(10000)],
                   policy=[{"id": "s", "priority": 1, "target": "rrsp", "perYearCap": 3000}], limit=50000)
        y = run(ws)[0][0]
        # minimum 4,000 from A; B receives the 3,000 deposit; deduction 3,000 -> TI 24,000 - 3,000 = 21,000
        self.assertEqual(y["rrifMinimumWithdrawal"], 4000.0)
        self.assertEqual(y["contributions"]["rrsp"], 3000.0)
        self.assertEqual(y["balances"]["rrsp"], 100000 - 4000 + 50000 + 3000)
        self.assertEqual(y["taxableIncome"], 21000.0)


class RoomAndDeductionTests(unittest.TestCase):
    def test_default_opening_limit_is_zero(self):
        # no rrspDeductionLimit: no room in the first year even with a salary; 18% * 100,000 arrives for year two
        ws = build(birth=1986, age=40, end=41, accounts=[{"id": "r", "type": "rrsp", "balance": 0}],
                   incomes=[inc("employment", 100000, 40)], expenses=[exp(50000)],
                   policy=[{"id": "s", "priority": 1, "target": "rrsp"}])
        ys, _ = run(ws)
        self.assertEqual(ys[0]["contributions"]["rrsp"], 0.0)
        self.assertEqual(ys[0]["taxableIncome"], 100000.0)
        self.assertEqual(ys[0]["rrspRoom"], 18000.0)
        self.assertEqual(ys[1]["contributions"]["rrsp"], 18000.0)
        self.assertEqual(ys[1]["taxableIncome"], 82000.0)  # policy deposit deducted (F1)
        self.assertEqual(ys[1]["rrspRoom"], 18000.0)  # 18,000 - 18,000 + 18% * 100,000

    def test_opening_limit_limits_year_one_and_policy_deposit_is_deducted(self):
        ws = build(birth=1986, age=40, end=41, accounts=[{"id": "r", "type": "rrsp", "balance": 0}],
                   incomes=[inc("employment", 100000, 40)], expenses=[exp(50000)], limit=10000,
                   policy=[{"id": "s", "priority": 1, "target": "rrsp"}])
        ys, _ = run(ws)
        self.assertEqual(ys[0]["contributions"]["rrsp"], 10000.0)
        self.assertEqual(ys[0]["taxableIncome"], 90000.0)
        self.assertEqual(ys[0]["balances"]["rrsp"], 10000.0)
        self.assertEqual(ys[0]["rrspRoom"], 18000.0)  # 10,000 - 10,000 + 18% * 100,000
        self.assertEqual(ys[1]["contributions"]["rrsp"], 18000.0)
        self.assertEqual(ys[1]["taxableIncome"], 82000.0)

    def test_policy_deposit_fixed_point(self):
        # salary 60,000, expenses 40,000, room 30,000: the deposit d is what the surplus after tax on (60,000 - d) allows:
        # d = 20,000 - tax(60,000 - d).  For TI between 38,500 and 48,000 the tax is
        #   0.14*TI - 2,513.42 + 0.0505*TI - 655.9445 - (875 - 0.05*(TI - 32,500)) + 450 = 0.2405*TI - 5,219.3645
        # so TI = 40,000 + tax -> TI = (40,000 - 5,219.3645) / 0.7595 = 45,794.1...
        ws = build(birth=1986, age=40, end=40, accounts=[{"id": "r", "type": "rrsp", "balance": 0}],
                   incomes=[inc("employment", 60000, 40)], expenses=[exp(40000)], limit=30000,
                   policy=[{"id": "s", "priority": 1, "target": "rrsp"}])
        y = run(ws)[0][0]
        ti_star = (40000 - 5219.3645) / 0.7595
        self.assertAlmostEqual(y["taxableIncome"], ti_star, delta=0.02)
        self.assertAlmostEqual(y["contributions"]["rrsp"], 60000 - ti_star, delta=0.02)
        # the fixed-point property: deposit + tax = surplus before the deposit
        self.assertAlmostEqual(y["contributions"]["rrsp"] + y["tax"]["total"], 20000.0, delta=0.01)
        self.assertEqual(y["balances"]["cash"], 0.0)  # everything left after tax was deposited

    def test_refund_stream_uses_the_entered_limit_in_year_one(self):
        # employment 100,000, no deposits, limit 10,000: extra deduction 10,000 -> refund = tax(100,000) - tax(90,000)
        # federal 10,000 * 0.205 = 2,050 ; Ontario basic 10,000 * 0.0915 = 915 ; surtax at 100,000 = 93.3049 (0 at 90,000);
        # premium 750 at both -> 3,058.3049
        ws = build(birth=1986, age=40, end=40, incomes=[inc("employment", 100000, 40), inc("tax-refund", 0, 40, assumeFullRrspContribution=True)],
                   expenses=[exp(50000)], limit=10000)
        y = run(ws)[0][0]
        self.assertEqual(y["taxRefund"], 3058.30)

    def test_refund_stream_without_limit_gets_nothing_in_year_one(self):
        ws = build(birth=1986, age=40, end=41, incomes=[inc("employment", 100000, 40), inc("tax-refund", 0, 40, assumeFullRrspContribution=True)],
                   expenses=[exp(50000)])
        ys, _ = run(ws)
        self.assertEqual(ys[0]["taxRefund"], 0.0)
        self.assertGreater(ys[1]["taxRefund"], 0.0)  # 18% * 100,000 = 18,000 of new room in year two


class RefundGateTests(unittest.TestCase):
    """D12 (SPEC §10.2): the full-RRSP refund needs no RRSP account, or some RRSP account with age <= conversion age."""

    def refund(self, accounts, age=60):
        ws = build(birth=1966, age=age, end=age, accounts=accounts,
                   incomes=[inc("employment", 100000, age), inc("tax-refund", 0, age, assumeFullRrspContribution=True)],
                   expenses=[exp(50000)], limit=10000)
        return run(ws)[0][0]["taxRefund"]

    def test_refund_skipped_once_every_rrsp_account_is_converted(self):
        # converted at 56, age 60: no unconverted account to deposit into -> no refund
        self.assertEqual(self.refund([{"id": "r", "type": "rrsp", "balance": 50000, "rrifConversionAge": 56}]), 0.0)

    def test_refund_paid_while_an_account_is_unconverted(self):
        # same limit 10,000 as the no-account case: tax(100,000) - tax(90,000) = 3,058.30 (see the year-one test above)
        self.assertEqual(self.refund([{"id": "r", "type": "rrsp", "balance": 50000}]), 3058.30)
        # converted at 60 means still unconverted in the year it turns 60 (converts at the end of that year)
        self.assertEqual(self.refund([{"id": "r", "type": "rrsp", "balance": 50000, "rrifConversionAge": 60}]), 3058.30)

    def test_one_unconverted_account_is_enough(self):
        # the converted account is empty so it adds no RRIF minimum to taxable income
        accts = [{"id": "a", "type": "rrsp", "balance": 0, "rrifConversionAge": 56},
                 {"id": "b", "type": "rrsp", "balance": 10000}]
        self.assertEqual(self.refund(accts), 3058.30)

    def test_no_rrsp_account_still_gets_the_refund(self):
        # deliberate asymmetry: the refund is a hypothetical deduction, not a deposit
        self.assertEqual(self.refund([]), 3058.30)

    def test_refund_stops_the_year_after_the_conversion_year(self):
        ws = build(birth=1966, age=59, end=61,
                   accounts=[{"id": "r", "type": "rrsp", "balance": 50000, "rrifConversionAge": 59}],
                   incomes=[inc("employment", 100000, 59), inc("tax-refund", 0, 59, assumeFullRrspContribution=True)],
                   expenses=[exp(50000)], limit=10000)
        ys = run(ws)[0]
        self.assertEqual(ys[0]["taxRefund"], 3058.30)  # age 59: unconverted until the end of the year
        self.assertEqual(ys[1]["taxRefund"], 0.0)  # age 60: RRIF
        self.assertEqual(ys[2]["taxRefund"], 0.0)

class NonRegBasisTests(unittest.TestCase):
    def test_acb_does_not_follow_unrealized_growth(self):
        # nonreg 100,000 at ACB 60,000, 100% equity at 5%; expenses 20,000 (tax is 0: TI < 20,000 and below the BPAs)
        # year 1: gain = 20,000 * (1 - 0.6) = 8,000 -> taxable 4,000 ; ACB 60,000 * (1 - 0.2) = 48,000 ; value
        #   (100,000 - 20,000) * 1.05 = 84,000
        # year 2: gain = 20,000 * (1 - 48,000/84,000) = 8,571.43 -> taxable 4,285.71 (T4037: ACB is cost, not market)
        acct = {"id": "n", "type": "nonreg", "balance": 100000, "bookValue": 60000, "assetMix": {"equity": 1, "bond": 0, "cash": 0}}
        ws = build(birth=1966, age=60, end=61, accounts=[acct], expenses=[exp(20000)], base={"returnAssumptions": {"equity": 0.05, "bond": 0.02, "cash": 0}})
        ys, _ = run(ws)
        self.assertEqual(ys[0]["withdrawals"]["nonreg"], 20000.0)
        self.assertEqual(ys[0]["taxableIncome"], 4000.0)
        self.assertEqual(ys[0]["balances"]["nonreg"], 84000.0)
        self.assertEqual(ys[1]["withdrawals"]["nonreg"], 20000.0)
        self.assertEqual(ys[1]["taxableIncome"], 4285.71)
        self.assertEqual(ys[1]["balances"]["nonreg"], 67200.0)

    def test_surplus_sweep_raises_acb_at_par(self):
        # year 1: other income 30,000, expenses 20,000, tax 3,055.78 (fed 1,896.72 + ON 859.0555 + premium 300) -> the
        # surplus 6,944.22 is swept into the non-registered account at par (ACB +6,944.22).  Year 2: no income, the
        # whole 16,944.22 is drawn and realizes no gain because ACB equals value (a stale ACB would show a gain).
        acct = {"id": "n", "type": "nonreg", "balance": 10000, "bookValue": 10000}
        other = {**inc("other", 30000, 60), "endAge": 60}
        ws = build(birth=1966, age=60, end=61, accounts=[acct], incomes=[other], expenses=[exp(20000)])
        ys, _ = run(ws)
        self.assertEqual(ys[0]["contributions"]["nonreg"], 6944.22)
        self.assertEqual(ys[0]["balances"]["nonreg"], 16944.22)
        self.assertEqual(ys[1]["withdrawals"]["nonreg"], 16944.22)
        self.assertEqual(ys[1]["taxableIncome"], 0.0)


class HomeSaleTests(unittest.TestCase):
    HOME = {"id": "h", "kind": "primary-home", "value": 500000, "appreciationRate": 0.0, "sellEvent": {"age": 60, "costsPct": 0.05}}

    def mortgage(self, balance, payment=1500, rate=0.05):
        return {"id": "m", "kind": "mortgage", "rate": rate, "termYears": 5, "amortizationYears": 20, "balance": balance,
                "monthlyPayment": payment, "paymentFrequency": "monthly"}

    def test_primary_home_sale_repays_mortgage_and_is_exempt(self):
        # net 475,000; mortgage 200,000 repaid first -> 275,000 to idle cash; no taxable gain (principal residence);
        # no scheduled payments after the payoff (balance 0) -> only the 30,000 of expenses leave
        ws = build(birth=1966, age=60, end=60, assets=[self.HOME], debts=[self.mortgage(200000)], expenses=[exp(30000)])
        y = run(ws)[0][0]
        self.assertEqual(y["cashflow"]["mortgagePayoffFromSale"], 200000.0)
        self.assertEqual(y["balances"]["debt"], 0.0)
        self.assertEqual(y["taxableIncome"], 0.0)
        self.assertEqual(y["balances"]["cash"], 245000.0)  # 275,000 - 30,000
        self.assertEqual(y["netWorth"], 245000.0)

    def test_gain_on_primary_home_is_not_taxed_but_other_asset_gain_is(self):
        home = {**self.HOME, "value": 100000, "appreciationRate": 0.05, "sellEvent": {"age": 62, "costsPct": 0}}
        boat = {"id": "o", "name": "boat", "kind": "other", "value": 100000, "appreciationRate": 0.05, "sellEvent": {"age": 62, "costsPct": 0}}
        base = dict(birth=1966, age=60, end=62, expenses=[exp(10000)], accounts=[{"id": "t", "type": "tfsa", "balance": 100000}])
        h = run(build(assets=[home], **base))[0][2]
        o = run(build(assets=[boat], **base))[0][2]
        # value at 62 = 100,000 * 1.05^2 = 110,250 : gain 10,250
        self.assertEqual(h["taxableIncome"], 0.0)  # exempt
        self.assertEqual(o["taxableIncome"], 5125.0)  # 50% of 10,250

    def test_other_asset_sale_never_repays_the_mortgage(self):
        boat = {"id": "o", "name": "boat", "kind": "other", "value": 100000, "appreciationRate": 0.05, "sellEvent": {"age": 62, "costsPct": 0}}
        ws = build(birth=1966, age=60, end=62, assets=[boat], debts=[self.mortgage(100000, payment=1000, rate=0.0)],
                   expenses=[exp(1)], accounts=[{"id": "t", "type": "tfsa", "balance": 100000}])
        y = run(ws)[0][2]
        self.assertEqual(y["cashflow"]["mortgagePayoffFromSale"], 0.0)
        self.assertEqual(y["balances"]["debt"], 64000.0)  # 100,000 - 3 * 12,000

    def test_proceeds_below_the_debt_leave_a_remainder(self):
        home = {**self.HOME, "value": 100000, "sellEvent": {"age": 60, "costsPct": 0}}
        ws = build(birth=1966, age=60, end=60, assets=[home], debts=[self.mortgage(150000, payment=1000, rate=0.0)],
                   accounts=[{"id": "t", "type": "tfsa", "balance": 50000}])
        y = run(ws)[0][0]
        # payoff 100,000 ; 50,000 left ; 12 payments of 1,000 -> 38,000 ; the TFSA pays them
        self.assertEqual(y["cashflow"]["mortgagePayoffFromSale"], 100000.0)
        self.assertEqual(y["balances"]["debt"], 38000.0)
        self.assertEqual(y["balances"]["tfsa"], 38000.0)

    def test_sale_proceeds_into_nonreg_enter_at_par(self):
        # 475,000 net - 200,000 payoff = 275,000 deposited at par (ACB 275,000); the 30,000 of expenses are then drawn
        # from it and realize no gain (a zero ACB would realize 30,000). Sale proceeds are not a contribution.
        nonreg = {"id": "n", "type": "nonreg", "balance": 0, "bookValue": 0}
        ws = build(birth=1966, age=60, end=60, assets=[self.HOME], debts=[self.mortgage(200000)], accounts=[nonreg],
                   expenses=[exp(30000)])
        y = run(ws)[0][0]
        self.assertEqual(y["withdrawals"]["nonreg"], 30000.0)
        self.assertEqual(y["taxableIncome"], 0.0)
        self.assertEqual(y["balances"]["nonreg"], 245000.0)
        self.assertEqual(y["contributions"]["nonreg"], 0.0)


class LegacyMatchTests(unittest.TestCase):
    def test_legacy_match_equals_equivalent_company_deposit(self):
        # F11 / CRA T4130: employer RRSP dollars are a taxable, pensionable, insurable benefit with an equal deduction
        # and they use room. A legacy `rrsp-match` year (personal 10,000 + employer 10,000) must equal a year with
        # employment contribution personal 10,000 + company 10,000.
        payroll = {"payroll": {"cpp": True, "ei": True, "cppOptOut65to69": False}}
        acct = {"id": "r", "type": "rrsp", "balance": 0}
        salary = inc("employment", 80000, 40)
        legacy = build(birth=1986, age=40, end=40, accounts=[acct], incomes=[salary], expenses=[exp(30000)], limit=20000,
                       policy=[{"id": "m", "priority": 1, "target": "rrsp-match", "matchRate": 1.0, "perYearCap": 10000}], base=payroll)
        setup = build(
            birth=1986, age=40, end=40, accounts=[acct], expenses=[exp(30000)], limit=20000,
            incomes=[{**salary, "employmentContribution": {"accountId": "r", "personal": {"mode": "fixed", "value": 10000},
                                                           "company": {"mode": "fixed", "value": 10000}}}],
            base=payroll)
        a, b = run(legacy)[0][0], run(setup)[0][0]
        for key in ("taxableIncome", "rrspRoom"):
            self.assertEqual(a[key], b[key], key)
        self.assertEqual(a["payroll"]["total"], b["payroll"]["total"])
        self.assertEqual(a["tax"]["total"], b["tax"]["total"])
        self.assertEqual(a["balances"]["rrsp"], 20000.0)
        self.assertEqual(a["contributions"]["rrsp"], 20000.0)
        self.assertEqual(a["income"]["other"], 10000.0)  # the employer benefit
        # earnings 90,000 for payroll (80,000 + 10,000 benefit); the deduction removes benefit and personal part:
        # TI = 80,000 + 10,000 - 20,000 - enhanced CPP
        pr = compute_payroll(90000, 40, True, True, False, 0.0, T, 2026)
        self.assertEqual(a["payroll"]["total"], pr.total)
        self.assertAlmostEqual(a["taxableIncome"], 70000 - pr.enhanced_cpp_deduction, places=2)
        # earned income (employment + benefit) = 90,000 -> next year's room 18% = 16,200 ; used all 20,000
        self.assertEqual(a["rrspRoom"], 16200.0)


if __name__ == "__main__":
    unittest.main()
