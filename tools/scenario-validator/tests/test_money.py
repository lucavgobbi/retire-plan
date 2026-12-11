import unittest

from validator.money import js_round, round_6dp, round_cent


class RoundCentTests(unittest.TestCase):
    def test_half_up_simple(self):
        # 0.125*100 = 12.5 exactly -> JS Math.round(12.5) = 13 -> 0.13
        self.assertEqual(round_cent(0.125), 0.13)
        # 2.675*100 evaluates to exactly 267.5 in binary -> 268 -> 2.68 (JS: Math.round(2.675*100)/100 === 2.68)
        self.assertEqual(round_cent(2.675), 2.68)

    def test_1_005_style_float_edges(self):
        # 1.005*100 = 100.49999999999999 -> 100 -> 1.0 (JS: Math.round(1.005*100)/100 === 1)
        self.assertEqual(round_cent(1.005), 1.0)
        # 1.015*100 = 101.49999999999999 -> 101 -> 1.01
        self.assertEqual(round_cent(1.015), 1.01)
        # 1.025*100 = 102.49999999999999 -> 102 -> 1.02
        self.assertEqual(round_cent(1.025), 1.02)
        # 8.345*100 = 834.5 exactly -> 835 -> 8.35
        self.assertEqual(round_cent(8.345), 8.35)

    def test_negative_ties_go_toward_positive_infinity(self):
        # JS Math.round(-12.5) = -12 (ties toward +inf) -> -0.12 ; Math.round(-12.6) = -13
        self.assertEqual(round_cent(-0.125), -0.12)
        self.assertEqual(round_cent(-0.126), -0.13)
        # Math.round(-0.4) = -0 -> equals 0
        self.assertEqual(round_cent(-0.004), 0.0)

    def test_js_round_known_edges(self):
        self.assertEqual(js_round(0.5), 1.0)
        self.assertEqual(js_round(-0.5), 0.0)
        self.assertEqual(js_round(2.5), 3.0)
        self.assertEqual(js_round(-2.5), -2.0)
        # 0.49999999999999994 is the largest double below 0.5: JS gives 0 (floor(x+0.5) would give 1)
        self.assertEqual(js_round(0.49999999999999994), 0.0)
        # 2**52+1 is an odd integer; x+0.5 would round to even, Math.round keeps it
        self.assertEqual(js_round(4503599627370497.0), 4503599627370497.0)

    def test_non_finite_passthrough(self):
        self.assertEqual(round_cent(float("inf")), float("inf"))

    def test_whole_and_cent_values_unchanged(self):
        for v in (0.0, 1.0, 1234.56, 0.01, 99999.99):
            self.assertEqual(round_cent(v), v)

    def test_round_6dp(self):
        # 0.2965000000000001*1e6 = 296500.0000000001 -> 296500 -> 0.2965
        self.assertEqual(round_6dp(0.2965000000000001), 0.2965)
        # 0.0000005 * 1e6 = 0.5 -> 1 -> 0.000001
        self.assertEqual(round_6dp(0.0000005), 0.000001)
        self.assertEqual(round_6dp(0.43409649), 0.434096)


if __name__ == "__main__":
    unittest.main()
