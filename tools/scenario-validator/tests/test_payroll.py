import unittest

from validator.payroll import compute_payroll
from validator.tables import load_tables

T = load_tables()


def pay(earnings, age=40, cpp_on=True, ei_on=True, opt_out=False, cpp_pension=0.0, calendar_year=2026):
    return compute_payroll(earnings, age, cpp_on, ei_on, opt_out, cpp_pension, T, calendar_year)


class PayrollTests(unittest.TestCase):
    def test_50k(self):
        # band = 50,000 - 3,500 = 46,500
        # base 46,500*0.0495 = 2,301.75 ; first additional 46,500*0.01 = 465.00 (combined 46,500*0.0595 = 2,766.75)
        # EI 50,000*0.0163 = 815.00 ; total 2,301.75 + 465 + 815 = 3,581.75
        r = pay(50000)
        self.assertEqual(r.cpp_base, 2301.75)
        self.assertEqual(r.cpp_additional, 465.00)
        self.assertEqual(r.cpp2, 0.0)
        self.assertEqual(r.ei, 815.00)
        self.assertEqual(r.total, 3581.75)
        self.assertEqual(r.enhanced_cpp_deduction, 465.00)
        self.assertEqual(r.ei_refund, 0.0)
        self.assertEqual(r.net_cost, 3581.75)

    def test_80k_above_ympe(self):
        # band capped at 74,600 - 3,500 = 71,100: base 3,519.45 ; additional 711.00
        # CPP2 (80,000 - 74,600)*0.04 = 5,400*0.04 = 216.00 ; EI capped 68,900*0.0163 = 1,123.07
        # total 3,519.45 + 711 + 216 + 1,123.07 = 5,569.52 ; enhanced 711 + 216 = 927.00
        r = pay(80000)
        self.assertEqual(r.cpp_base, 3519.45)
        self.assertEqual(r.cpp_additional, 711.00)
        self.assertEqual(r.cpp2, 216.00)
        self.assertEqual(r.ei, 1123.07)
        self.assertEqual(r.total, 5569.52)
        self.assertEqual(r.enhanced_cpp_deduction, 927.00)

    def test_90k_above_yampe(self):
        # CPP2 capped (85,000 - 74,600)*0.04 = 416.00 ; total 3,519.45 + 711 + 416 + 1,123.07 = 5,769.52
        r = pay(90000)
        self.assertEqual(r.cpp2, 416.00)
        self.assertEqual(r.total, 5769.52)
        self.assertEqual(r.enhanced_cpp_deduction, 1127.00)

    def test_official_2026_maximums(self):
        r = pay(1_000_000)
        self.assertEqual(r.cpp_base, 3519.45)
        self.assertEqual(r.cpp_additional, 711.00)
        self.assertEqual(r.cpp2, 416.00)
        self.assertEqual(r.ei, 1123.07)

    def test_exactly_at_ceilings(self):
        # earnings == YMPE: no CPP2 ; earnings == YAMPE: CPP2 at max
        self.assertEqual(pay(74600).cpp2, 0.0)
        self.assertEqual(pay(74600).cpp_base, 3519.45)
        self.assertEqual(pay(85000).cpp2, 416.00)

    def test_30k(self):
        # band 26,500: base 26,500*0.0495 = 1,311.75 ; add 265.00 ; EI 30,000*0.0163 = 489.00
        # total 1,311.75 + 265 + 489 = 2,065.75 ; not refunded (above $2,000)
        r = pay(30000)
        self.assertEqual(r.cpp_base, 1311.75)
        self.assertEqual(r.cpp_additional, 265.00)
        self.assertEqual(r.ei, 489.00)
        self.assertEqual(r.total, 2065.75)
        self.assertEqual(r.ei_refund, 0.0)

    def test_cent_rounding_and_split(self):
        # earnings 12,345.67: band 8,845.67 ; combined 8,845.67*0.0595 = 526.317365 -> 526.32
        # base share 526.32*0.0495/0.0595 = 437.8629 -> 437.86 ; additional residual 526.32 - 437.86 = 88.46
        # (direct: 8,845.67*0.0495 = 437.8606 -> 437.86 ; 8,845.67*0.01 = 88.4567 -> 88.46)
        # EI 12,345.67*0.0163 = 201.234421 -> 201.23
        r = pay(12345.67)
        self.assertEqual(r.cpp_base, 437.86)
        self.assertEqual(r.cpp_additional, 88.46)
        self.assertEqual(r.ei, 201.23)
        self.assertEqual(r.total, 727.55)  # 437.86 + 88.46 + 201.23

    def test_ei_refund_threshold_inclusive(self):
        # earnings 1,500: CPP band 0 -> 0 ; EI 1,500*0.0163 = 24.45 -> fully refunded ; net cost 0
        r = pay(1500)
        self.assertEqual(r.cpp_base, 0.0)
        self.assertEqual(r.ei, 24.45)
        self.assertEqual(r.ei_refund, 24.45)
        self.assertEqual(r.total, 24.45)
        self.assertEqual(r.net_cost, 0.0)
        # exactly 2,000: EI 32.60 refunded (inclusive)
        r = pay(2000)
        self.assertEqual(r.ei, 32.60)
        self.assertEqual(r.ei_refund, 32.60)
        # 2,000.01: EI 32.600163 -> 32.60, not refunded
        r = pay(2000.01)
        self.assertEqual(r.ei, 32.60)
        self.assertEqual(r.ei_refund, 0.0)
        self.assertEqual(r.net_cost, 32.60)

    def test_ei_refund_needs_ei_on(self):
        r = pay(1500, ei_on=False)
        self.assertEqual(r.ei, 0.0)
        self.assertEqual(r.ei_refund, 0.0)

    def test_toggles_independent(self):
        r = pay(50000, cpp_on=False)  # EI only
        self.assertEqual((r.cpp_base, r.cpp_additional, r.cpp2), (0.0, 0.0, 0.0))
        self.assertEqual(r.total, 815.00)
        r = pay(50000, ei_on=False)  # CPP only: 2,301.75 + 465
        self.assertEqual(r.ei, 0.0)
        self.assertEqual(r.total, 2766.75)
        r = pay(50000, cpp_on=False, ei_on=False)
        self.assertEqual(r.total, 0.0)
        self.assertEqual(r.net_cost, 0.0)

    def test_zero_and_negative_earnings(self):
        for e in (0.0, -500.0):
            r = pay(e)
            self.assertEqual(r.total, 0.0)
            self.assertEqual(r.ei_refund, 0.0)

    def test_cpp_age_window(self):
        # CPP applies at 18..69 only; EI is age independent (815.00 at 50,000)
        for age, cpp in ((17, 0.0), (18, 2301.75), (40, 2301.75), (69, 2301.75), (70, 0.0)):
            r = pay(50000, age=age)
            self.assertEqual(r.cpp_base, cpp, age)
            self.assertEqual(r.ei, 815.00, age)

    def test_opt_out_65_to_69(self):
        # opt-out + age 66 + positive CPP pension: both CPP portions suppressed, EI stays
        r = pay(90000, age=66, opt_out=True, cpp_pension=12000.0)
        self.assertEqual((r.cpp_base, r.cpp_additional, r.cpp2), (0.0, 0.0, 0.0))
        self.assertEqual(r.enhanced_cpp_deduction, 0.0)
        self.assertEqual(r.total, 1123.07)
        # no CPP pension received -> no opt-out
        self.assertEqual(pay(50000, age=66, opt_out=True, cpp_pension=0.0).cpp_base, 2301.75)
        # opt-out flag off -> CPP applies even with pension
        self.assertEqual(pay(50000, age=66, opt_out=False, cpp_pension=12000.0).cpp_base, 2301.75)
        # age window of the opt-out: 64 not eligible, 65 and 69 are
        self.assertEqual(pay(50000, age=64, opt_out=True, cpp_pension=12000.0).cpp_base, 2301.75)
        self.assertEqual(pay(50000, age=65, opt_out=True, cpp_pension=12000.0).cpp_base, 0.0)
        self.assertEqual(pay(50000, age=69, opt_out=True, cpp_pension=12000.0).cpp_base, 0.0)
        # age 70: no CPP anyway
        self.assertEqual(pay(50000, age=70, opt_out=True, cpp_pension=12000.0).cpp_base, 0.0)

    def test_opt_out_requires_cpp_on(self):
        r = pay(50000, age=66, cpp_on=False, opt_out=True, cpp_pension=12000.0)
        self.assertEqual(r.total, 815.00)


if __name__ == "__main__":
    unittest.main()
