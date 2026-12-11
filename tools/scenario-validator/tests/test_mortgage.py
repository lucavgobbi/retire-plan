import unittest

from validator.mortgage import mortgage_year, periodic_rate, periods_per_year


class MortgageTests(unittest.TestCase):
    def test_periods(self):
        self.assertEqual(periods_per_year(None), 12)
        self.assertEqual(periods_per_year("monthly"), 12)
        self.assertEqual(periods_per_year("biweekly"), 26)
        self.assertEqual(periods_per_year("weekly"), 52)
        with self.assertRaises(ValueError):
            periods_per_year("daily")

    def test_semi_annual_periodic_rate(self):
        # Canadian convention (Interest Act s.6: rate stated yearly or half-yearly): i_k = (1 + r/2)^(2/k) - 1.
        # r = 5%, monthly: 1.025^(1/6) - 1 = 0.0041239 ; twelve periods compound to 1.025^2 = 1.050625
        i = periodic_rate(0.05, 12)
        self.assertAlmostEqual(i, 0.0041239, places=7)
        self.assertAlmostEqual((1 + i) ** 12, 1.050625, places=12)
        # k = 2 returns exactly r/2 ; zero rate gives zero ; biweekly 26 periods compound to the same 1.050625
        self.assertAlmostEqual(periodic_rate(0.05, 2), 0.025, places=15)
        self.assertEqual(periodic_rate(0.0, 12), 0.0)
        self.assertAlmostEqual((1 + periodic_rate(0.05, 26)) ** 26, 1.050625, places=12)

    def test_monthly_year_matches_closed_form(self):
        bal, rate, pay = 100_000.0, 0.06, 1_000.0
        y = mortgage_year(bal, rate, pay, "monthly")
        i = (1 + rate / 2) ** (1 / 6) - 1
        expected_end = bal * (1 + i) ** 12 - pay * ((1 + i) ** 12 - 1) / i
        self.assertAlmostEqual(y.end_balance, expected_end, places=6)
        self.assertAlmostEqual(y.payments_due, 12_000.0, places=9)
        # interest = payments - principal repaid
        self.assertAlmostEqual(y.interest, 12_000.0 - (bal - expected_end), places=6)
        self.assertFalse(y.negative_amortization)

    def test_biweekly_uses_26_periods(self):
        y = mortgage_year(52_000.0, 0.0, 100.0, "biweekly")
        self.assertAlmostEqual(y.payments_due, 2_600.0)
        self.assertAlmostEqual(y.end_balance, 49_400.0)

    def test_payoff_year_caps_last_payment(self):
        # zero rate: 1500 owing, 1000/month -> pays 1000 then 500, then stops
        y = mortgage_year(1_500.0, 0.0, 1_000.0, "monthly")
        self.assertAlmostEqual(y.payments_due, 1_500.0)
        self.assertEqual(y.end_balance, 0.0)

    def test_payoff_with_interest(self):
        # 1 month of interest on 1200 at 12% nominal (semi-annual): 1200 * (1.06^(1/6) - 1) = 11.7105 ; payment 2000 capped
        i = 1.06 ** (1 / 6) - 1
        y = mortgage_year(1_200.0, 0.12, 2_000.0, "monthly")
        self.assertAlmostEqual(y.payments_due, 1_200.0 * (1 + i), places=9)
        self.assertAlmostEqual(y.interest, 1_200.0 * i, places=9)
        self.assertAlmostEqual(y.interest, 11.7105, places=3)
        self.assertEqual(y.end_balance, 0.0)

    def test_negative_amortization_flag(self):
        y = mortgage_year(100_000.0, 0.12, 500.0, "monthly")  # interest 1000/month > payment
        self.assertTrue(y.negative_amortization)
        self.assertGreater(y.end_balance, 100_000.0)

    def test_zero_balance(self):
        y = mortgage_year(0.0, 0.05, 1_000.0, "monthly")
        self.assertEqual(y.payments_due, 0.0)
        self.assertEqual(y.end_balance, 0.0)


if __name__ == "__main__":
    unittest.main()
