import unittest

from validator.policy import Job, PolicyContext, plan_employment_deposits, run_savings_policy


def ctx(**kw):
    base = dict(
        age=40, surplus=10_000.0, proactive_draw=0.0, tfsa_room=7_000.0, rrsp_room=5_000.0, debt_remaining=0.0,
        has_tfsa=True, has_rrsp=True, has_nonreg=True, has_named_cash=False, has_wages=True, company_booked=False,
    )
    base.update(kw)
    return PolicyContext(**base)


class SavingsPolicyTests(unittest.TestCase):
    def test_priority_order_caps_room_and_sweep(self):
        steps = [
            {"id": "b", "priority": 2, "target": "rrsp"},
            {"id": "a", "priority": 1, "target": "tfsa", "perYearCap": 6_000},
        ]
        r = run_savings_policy(steps, ctx())
        self.assertEqual(r.tfsa, 6_000.0)
        self.assertEqual(r.rrsp, 4_000.0)  # remaining budget below the 5000 room
        self.assertEqual(r.nonreg, 0.0)

    def test_room_binds_then_sweep_to_nonreg(self):
        r = run_savings_policy([{"id": "a", "priority": 1, "target": "rrsp"}], ctx(surplus=9_000.5))
        self.assertEqual(r.rrsp, 5_000.0)
        self.assertEqual(r.nonreg, 4_000.5)

    def test_cash_contrib_counts_only_explicit_cash_steps(self):
        steps = [{"id": "c", "priority": 1, "target": "cash", "perYearCap": 300}]
        r = run_savings_policy(steps, ctx(has_nonreg=False))
        self.assertEqual((r.cash_contrib, r.idle_cash), (300.0, 10_000.0))  # leftover swept to idle is not a contribution
        r = run_savings_policy(steps, ctx(has_named_cash=True))
        self.assertEqual((r.cash_named, r.cash_contrib, r.idle_cash), (300.0, 300.0, 0.0))
        r = run_savings_policy([{"id": "p", "priority": 1, "target": "mortgage-prepay", "perYearCap": 3_000}], ctx(debt_remaining=9_000.0))
        self.assertEqual((r.cash_contrib, r.idle_cash), (0.0, 7_000.0))

    def test_sweep_to_idle_cash_without_nonreg(self):
        r = run_savings_policy([], ctx(has_nonreg=False, surplus=123.45))
        self.assertEqual(r.idle_cash, 123.45)

    def test_until_age_inclusive(self):
        steps = [{"id": "a", "priority": 1, "target": "tfsa", "untilAge": 40}]
        self.assertEqual(run_savings_policy(steps, ctx(age=40)).tfsa, 7_000.0)
        self.assertEqual(run_savings_policy(steps, ctx(age=41)).tfsa, 0.0)

    def test_prepay_is_terminal(self):
        steps = [
            {"id": "p", "priority": 1, "target": "mortgage-prepay", "perYearCap": 3_000},
            {"id": "t", "priority": 2, "target": "tfsa"},
        ]
        r = run_savings_policy(steps, ctx(debt_remaining=50_000.0))
        self.assertEqual(r.prepay, 3_000.0)
        self.assertEqual(r.tfsa, 0.0)
        self.assertEqual(r.idle_cash, 7_000.0)  # leftover kept as idle cash, not swept

    def test_prepay_without_debt_is_not_terminal(self):
        steps = [{"id": "p", "priority": 1, "target": "mortgage-prepay"}, {"id": "t", "priority": 2, "target": "tfsa"}]
        r = run_savings_policy(steps, ctx(debt_remaining=0.0))
        self.assertEqual((r.prepay, r.tfsa), (0.0, 7_000.0))

    def test_prepay_capped_by_debt(self):
        r = run_savings_policy([{"id": "p", "priority": 1, "target": "mortgage-prepay"}], ctx(debt_remaining=2_500.0))
        self.assertEqual(r.prepay, 2_500.0)

    def test_planned_draw_suppresses_ordinary_rrsp_step(self):
        r = run_savings_policy([{"id": "a", "priority": 1, "target": "rrsp"}], ctx(proactive_draw=1_000.0))
        self.assertEqual(r.rrsp, 0.0)

    def test_match_step_adds_employer_dollars(self):
        r = run_savings_policy([{"id": "m", "priority": 1, "target": "rrsp-match", "matchRate": 1.0}], ctx(rrsp_room=5_000.0))
        self.assertEqual((r.rrsp, r.rrsp_employer), (2_500.0, 2_500.0))


class EmploymentDepositTests(unittest.TestCase):
    def job(self, **c):
        contrib = {"accountId": "r", "personal": {"mode": "fixed", "value": 3_000}, "company": {"mode": "match", "value": 0.5}}
        contrib.update(c)
        return Job("j", base=80_000.0, gross=88_000.0, contribution=contrib, destination_ok=True)

    def test_fixed_personal_and_match(self):
        deps, warn = plan_employment_deposits([self.job()], room=10_000.0, affordable=lambda p, c: True)
        self.assertEqual((deps[0].personal, deps[0].match, deps[0].company), (3_000.0, 1_500.0, 0.0))
        self.assertEqual(warn, [])

    def test_company_dollars_take_room_first(self):
        j = self.job(company={"mode": "fixed", "value": 9_000}, personal={"mode": "fixed", "value": 3_000})
        deps, warn = plan_employment_deposits([j], room=10_000.0, affordable=lambda p, c: True)
        self.assertEqual(deps[0].company, 9_000.0)
        self.assertEqual(deps[0].personal, 1_000.0)  # only 1000 of room left

    def test_percent_of_base_salary(self):
        j = self.job(personal={"mode": "salary-percent", "value": 0.05}, company={"mode": "salary-percent", "value": 0.03})
        deps, _ = plan_employment_deposits([j], room=1e6, affordable=lambda p, c: True)
        self.assertAlmostEqual(deps[0].personal, 4_000.0)
        self.assertAlmostEqual(deps[0].company, 2_400.0)

    def test_net_wage_limit_bisection_finds_largest_cent(self):
        deps, _ = plan_employment_deposits([self.job(company={"mode": "fixed", "value": 0})], room=1e6, affordable=lambda p, c: p <= 1_234.56)
        self.assertEqual(deps[0].personal, 1_234.56)

    def test_blocked_destination_warns(self):
        j = self.job()
        j.destination_ok = False
        deps, warn = plan_employment_deposits([j], room=1e6, affordable=lambda p, c: True)
        self.assertEqual(deps[0].personal, 0.0)
        self.assertEqual(len(warn), 1)


if __name__ == "__main__":
    unittest.main()
