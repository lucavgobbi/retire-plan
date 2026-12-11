/**
 * Mortgage amortization — one year of payments at the given frequency.
 *
 * Canadian nominal rates are compounded semi-annually, then converted to the payment
 * frequency using `(1 + r/2)^(2/k) - 1`.
 *
 * Period loop: interest_p = balance_p x periodicRate(annualRate, paymentsPerYear); the payment is
 * applied after interest, clamped so the final payment never overshoots the payoff.
 * If the payment cannot cover a period's interest the balance rises (negative
 * amortization) — the caller decides whether that is a warning; this function
 * simply reports the larger positive end balance (Review Focus #5).
 */

export interface MortgageYearResult {
  endBalance: number;
  interest: number;
  principalPaid: number;
  paymentsMade: number;
}

/** Converts a Canadian nominal annual rate with semi-annual compounding to k payments/year. */
export function periodicRate(annualRate: number, paymentsPerYear: number): number {
  const periods = Math.max(1, Math.floor(paymentsPerYear));
  return Math.pow(1 + annualRate / 2, 2 / periods) - 1;
}

export function mortgageYear(m: {
  balance: number;
  annualRate: number;
  monthlyPayment: number;
  /** Payments per year: 12 monthly (default), 26 biweekly, 52 weekly. */
  paymentsPerYear?: number;
}): MortgageYearResult {
  const periods = Math.max(1, Math.floor(m.paymentsPerYear ?? 12));
  const start = Math.max(0, m.balance);
  let balance = start;
  let interest = 0;
  let paymentsMade = 0;
  const rate = periodicRate(m.annualRate, periods);

  for (let period = 0; period < periods && balance > 0; period++) {
    const periodInterest = balance * rate;
    interest += periodInterest;
    const payment = Math.min(m.monthlyPayment, balance + periodInterest);
    balance = Math.max(0, balance + periodInterest - payment);
    paymentsMade++;
  }

  return { endBalance: balance, interest, principalPaid: start - balance, paymentsMade };
}
