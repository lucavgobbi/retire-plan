import unittest

from validator.accounts import (
    Account,
    credit_cash_interest,
    deposit_pro_rata,
    floor_cent,
    grow_account,
    nonreg_grow_acb,
    nonreg_withdraw,
    eligible_rrsp,
    is_converted,
    rrif_share,
    withdraw_rrsp,
    rrsp_new_room,
    rrsp_next_room,
    tfsa_next_room,
    tfsa_start_room,
    withdraw_pro_rata,
)

TABLES = {
    "tfsa": {"annualLimit": 7000, "cumulativeRoomAsOf2026": 109000, "roomStartAge": 18},
    "rrsp": {"incomeRate": 0.18, "annualLimit": 33810},
}


class RoomTests(unittest.TestCase):
    def test_tfsa_start(self):
        self.assertEqual(tfsa_start_room(17, TABLES), 0.0)
        self.assertEqual(tfsa_start_room(18, TABLES), 109000.0)

    def test_tfsa_next_room(self):
        # 109000 - 5000 contributed + 2000 withdrawn + 7000 new limit
        self.assertEqual(tfsa_next_room(109000, 5000, 2000, 40, TABLES), 113000.0)
        # not yet eligible next year (age 16 -> 17 < 18)
        self.assertEqual(tfsa_next_room(0, 0, 0, 16, TABLES), 0.0)
        # becomes eligible at age+1 == 18
        self.assertEqual(tfsa_next_room(0, 0, 0, 17, TABLES), 7000.0)
        # never negative
        self.assertEqual(tfsa_next_room(100, 500, 0, 16, TABLES), 0.0)

    def test_rrsp_new_room(self):
        self.assertAlmostEqual(rrsp_new_room(100_000, 40, TABLES), 18_000.0)
        self.assertEqual(rrsp_new_room(1_000_000, 40, TABLES), 33_810.0)
        self.assertEqual(rrsp_new_room(100_000, 72, TABLES), 0.0)
        self.assertAlmostEqual(rrsp_new_room(100_000, 71, TABLES), 18_000.0)
        self.assertEqual(rrsp_new_room(-5, 40, TABLES), 0.0)

    def test_rrsp_next_room(self):
        # previous 1000, deposits 4000, earns 18% of 50000 = 9000 -> 6000
        self.assertAlmostEqual(rrsp_next_room(1000, 4000, 50_000, 40, TABLES), 6000.0)


class ProRataTests(unittest.TestCase):
    def accts(self):
        return [Account("a", "rrsp", 300.0), Account("b", "rrsp", 100.0), Account("c", "tfsa", 50.0)]

    def test_deposit_proportional_to_balances(self):
        a = self.accts()
        deposit_pro_rata(a, "rrsp", 40.0)
        self.assertAlmostEqual(a[0].balance, 330.0)
        self.assertAlmostEqual(a[1].balance, 110.0)
        self.assertEqual(a[2].balance, 50.0)

    def test_deposit_to_empty_group_goes_to_first(self):
        a = [Account("a", "rrsp", 0.0), Account("b", "rrsp", 0.0)]
        deposit_pro_rata(a, "rrsp", 25.0)
        self.assertEqual((a[0].balance, a[1].balance), (25.0, 0.0))

    def test_withdraw_proportional_and_capped(self):
        a = self.accts()
        withdraw_pro_rata(a, "rrsp", 100.0)
        self.assertAlmostEqual(a[0].balance, 225.0)
        self.assertAlmostEqual(a[1].balance, 75.0)
        withdraw_pro_rata(a, "rrsp", 1e9)
        self.assertEqual((a[0].balance, a[1].balance), (0.0, 0.0))


class RrifAccountTests(unittest.TestCase):
    def accts(self):
        return [Account("a", "rrsp", 100000.0, conversion_age=65), Account("b", "rrsp", 50000.0), Account("t", "tfsa", 10.0)]

    def test_conversion_is_the_year_after_the_conversion_age(self):
        a, b, t = self.accts()
        self.assertFalse(is_converted(a, 65))  # conversion year: still takes deposits, no minimum
        self.assertTrue(is_converted(a, 66))
        self.assertFalse(is_converted(b, 71))
        self.assertTrue(is_converted(b, 72))
        self.assertFalse(is_converted(t, 99))

    def test_rrsp_deposits_skip_converted_accounts(self):
        accts = self.accts()
        self.assertEqual([x.id for x in eligible_rrsp(accts, 66)], ["b"])
        deposit_pro_rata(accts, "rrsp", 1000.0, 66)
        self.assertEqual((accts[0].balance, accts[1].balance), (100000.0, 51000.0))
        # nothing eligible: no-op
        deposit_pro_rata(accts, "rrsp", 1000.0, 80)
        self.assertEqual(accts[1].balance, 51000.0)

    def test_minimums_then_pro_rata_discretionary_draw(self):
        accts = self.accts()
        mins = {"a": 4000.0}
        # converted share of a discretionary draw: (100,000 - 4,000) / (96,000 + 50,000)
        self.assertAlmostEqual(rrif_share(accts, mins), 96000 / 146000, places=12)
        withdraw_rrsp(accts, mins, 9600.0)
        self.assertAlmostEqual(accts[0].balance, 96000 - 9600 * 96000 / 146000, places=6)
        self.assertAlmostEqual(accts[1].balance, 50000 - 9600 * 50000 / 146000, places=6)

    def test_share_is_zero_when_balance_after_minimums_is_dust(self):
        # D11: total RRSP balance after minimums below $1.00 (including zero) -> convertedShare 0
        accts = self.accts()
        accts[0].balance, accts[1].balance = 100.4, 0.5  # after minimums: 0.4 + 0.5 = 0.9
        self.assertEqual(rrif_share(accts, {"a": 100.0}), 0.0)
        accts[0].balance, accts[1].balance = 100.0, 0.0
        self.assertEqual(rrif_share(accts, {"a": 100.0}), 0.0)
        # at exactly $1.00 the share applies again
        accts[0].balance, accts[1].balance = 100.5, 0.5
        self.assertAlmostEqual(rrif_share(accts, {"a": 100.0}), 0.5, places=12)


class NonRegTests(unittest.TestCase):
    def test_partial_draw_realizes_pro_rata_gain(self):
        gain, acb = nonreg_withdraw(market=10_000, acb=6_000, gross=2_500)
        self.assertAlmostEqual(gain, 1_000.0)  # 2500 * (1 - 0.6)
        self.assertAlmostEqual(acb, 4_500.0)

    def test_full_liquidation_consumes_all_basis_and_can_be_a_loss(self):
        gain, acb = nonreg_withdraw(market=4_000, acb=6_000, gross=4_000)
        self.assertAlmostEqual(gain, -2_000.0)
        self.assertEqual(acb, 0.0)

    def test_growth_leaves_acb_unchanged_unless_market_is_zero(self):
        # T4037 / ITA: ACB is cost; unrealized growth never changes it
        self.assertEqual(nonreg_grow_acb(6_000, 10_500), 6_000.0)
        self.assertEqual(nonreg_grow_acb(6_000, 5_000), 6_000.0)
        self.assertEqual(nonreg_grow_acb(6_000, 0.0), 0.0)


class ReturnsTests(unittest.TestCase):
    def test_grow_weighted_return_and_rounding(self):
        a = Account("x", "tfsa", 1000.01, {"equity": 0.5, "bond": 0.5, "cash": 0.0})
        grow_account(a, 0.10, 0.02, 0.0)  # r = 0.06
        self.assertEqual(a.balance, 1060.01)  # round_cent(1060.0106)

    def test_loss_floors_at_zero_and_missing_mix_does_not_grow(self):
        a = Account("x", "rrsp", 500.0, {"equity": 1.0, "bond": 0.0, "cash": 0.0})
        grow_account(a, -1.5, 0.0, 0.0)
        self.assertEqual(a.balance, 0.0)
        b = Account("y", "rrsp", 500.0, None)
        grow_account(b, 0.5, 0.5, 0.5)
        self.assertEqual(b.balance, 500.0)
        c = Account("z", "cash", 500.0, None, 0.03)
        grow_account(c, 0.5, 0.5, 0.5)
        self.assertEqual(c.balance, 500.0)

    def test_cash_interest(self):
        a = [Account("c1", "cash", 1000.0, interest_rate=0.0125), Account("c2", "cash", 333.33, interest_rate=0.02)]
        total = credit_cash_interest(a)
        self.assertEqual(a[0].balance, 1012.5)
        self.assertEqual(a[1].balance, 340.0)  # 333.33 + round_cent(6.6666) = 333.33 + 6.67
        self.assertEqual(total, 19.17)

    def test_floor_cent(self):
        self.assertEqual(floor_cent(0.29), 0.29)
        self.assertEqual(floor_cent(1.239), 1.23)


if __name__ == "__main__":
    unittest.main()
