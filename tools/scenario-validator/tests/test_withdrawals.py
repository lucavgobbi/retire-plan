import math
import unittest

from validator.withdrawals import fund_deficit, smallest_gross_draw


def flat(rate):
    return lambda w, g: rate * (w + 0.5 * max(0.0, g))


class GrossUpTests(unittest.TestCase):
    def test_smallest_cent_flat_tax(self):
        need = 1000.00
        rate = 0.30
        net = lambda g: g * (1 - rate)
        g = smallest_gross_draw(1e6, need, net)
        self.assertGreaterEqual(net(g), need - 1e-9)
        self.assertLess(net(round(g - 0.01, 2)), need - 1e-9)  # one cent less is not enough
        self.assertEqual(g, 1428.58)  # 1000 / 0.7 = 1428.5714... -> next cent

    def test_matches_brute_force_on_progressive_tax(self):
        def tax(x):  # 10% to 1000, then 40%
            return 0.1 * min(x, 1000) + 0.4 * max(0, x - 1000)

        for need in (1.0, 899.99, 900.0, 1234.56, 5000.0):
            net = lambda g: g - tax(g)
            g = smallest_gross_draw(1e6, need, net)
            cents = int(round(g * 100))
            self.assertGreaterEqual(net(cents / 100), need - 1e-9)
            self.assertLess(net((cents - 1) / 100), need - 1e-9)

    def test_insufficient_balance_draws_everything(self):
        self.assertEqual(smallest_gross_draw(500.0, 10_000.0, lambda g: g * 0.8), 500.0)

    def test_zero_need(self):
        self.assertEqual(smallest_gross_draw(500.0, 0.0, lambda g: g), 0.0)


class CashTfsaRoundingTests(unittest.TestCase):
    """SPEC §9.1: cash and TFSA draws are the smallest whole-cent amount covering the remaining need, capped at the balance."""

    def draw(self, kind, need, bal):
        r = fund_deficit(need, [kind], {kind: bal}, 0.0, lambda w, g: 0.0, 0.0, 0.0)
        return getattr(r, kind), r.residual

    def test_rounds_up_to_the_cent(self):
        for kind in ("cash", "tfsa"):
            self.assertEqual(self.draw(kind, 1000.005, 5000.0)[0], 1000.01)
            self.assertEqual(self.draw(kind, 1000.001, 5000.0)[0], 1000.01)
            self.assertEqual(self.draw(kind, 250.0, 5000.0)[0], 250.0)  # whole cents unchanged
            self.assertEqual(self.draw(kind, 0.01, 5000.0)[0], 0.01)

    def test_capped_at_the_balance(self):
        for kind in ("cash", "tfsa"):
            self.assertEqual(self.draw(kind, 1000.005, 600.0), (600.0, 400.005))
            self.assertEqual(self.draw(kind, 1000.0, 1000.004)[0], 1000.0)  # exact need, no extra cent

    def test_fractional_remainder_after_a_taxed_draw_is_rounded_up(self):
        # RRSP draw 200 at 20% flat tax nets 160: remaining 840 stays whole; with 33.3% tax it is 133.4 -> remaining 866.6
        r = fund_deficit(1000.0, ["rrsp", "tfsa"], {"rrsp": 200.0, "tfsa": 5000.0}, 0.0, lambda w, g: w / 3.0, 0.0, 0.0)
        self.assertEqual(r.rrsp, 200.0)
        self.assertEqual(r.tfsa, 866.67)  # remaining 1000 - (200 - 66.666...) = 866.666... -> 866.67


class FundDeficitTests(unittest.TestCase):
    def test_order_and_tax_free_sources(self):
        res = fund_deficit(
            need=1500.0,
            order=["cash", "tfsa", "rrsp", "nonreg"],
            available={"cash": 1000.0, "tfsa": 800.0, "rrsp": 5000.0, "nonreg": 5000.0},
            nonreg_acb=5000.0,
            tax_fn=flat(0.2),
            rrsp_withdrawn=0.0,
            gains=0.0,
        )
        self.assertEqual((res.cash, res.tfsa, res.rrsp, res.nonreg), (1000.0, 500.0, 0.0, 0.0))
        self.assertEqual(res.residual, 0.0)

    def test_rrsp_grossed_up_for_its_own_tax(self):
        res = fund_deficit(800.0, ["rrsp", "tfsa", "nonreg"], {"rrsp": 1e5, "tfsa": 1e5, "nonreg": 0.0}, 0.0, flat(0.2), 0.0, 0.0)
        self.assertEqual(res.rrsp, 1000.0)  # 1000 * 0.8 = 800 exactly
        self.assertEqual(res.residual, 0.0)

    def test_nonreg_gain_tax(self):
        # market 10000, acb 5000 -> 50% gain; included at 50% -> taxable 25% of gross; tax 20% => 5% of gross
        res = fund_deficit(950.0, ["nonreg"], {"nonreg": 10_000.0}, 5_000.0, flat(0.2), 0.0, 0.0)
        self.assertEqual(res.nonreg, 1000.0)
        self.assertAlmostEqual(res.gains, 500.0)
        self.assertAlmostEqual(res.acb_after, 4_500.0)

    def test_carries_residual_to_next_type_then_shortfall(self):
        res = fund_deficit(
            2000.0, ["rrsp", "tfsa"], {"rrsp": 500.0, "tfsa": 600.0}, 0.0, flat(0.2), 0.0, 0.0
        )
        self.assertEqual(res.rrsp, 500.0)
        self.assertEqual(res.tfsa, 600.0)
        self.assertAlmostEqual(res.residual, 2000.0 - 400.0 - 600.0)

    def test_incremental_tax_is_priced_against_running_position(self):
        # tax is zero below 1000 of RRSP withdrawals, 50% above; 400 already withdrawn (e.g. RRIF minimum)
        tax = lambda w, g: 0.5 * max(0.0, w - 1000)
        res = fund_deficit(600.0, ["rrsp"], {"rrsp": 1e5}, 0.0, tax, 400.0, 0.0)
        # first 600 draws stay below the threshold -> no tax, gross == need
        self.assertEqual(res.rrsp, 600.0)
        res = fund_deficit(700.0, ["rrsp"], {"rrsp": 1e5}, 0.0, tax, 400.0, 0.0)
        # 600 free, remaining 100 net costs 200 gross: 800
        self.assertEqual(res.rrsp, 800.0)
        self.assertTrue(math.isclose(res.residual, 0.0, abs_tol=1e-9))


if __name__ == "__main__":
    unittest.main()
