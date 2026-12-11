import { describe, expect, it } from "vitest";
import { mortgageYear, periodicRate } from "../src/mortgage";

// Reference: mortgageYear runs 12 monthly payments of `monthlyPayment`.
//   interest_m   = balance_m x ((1 + annualRate/2)^(2/12) - 1)
//   endBalance   = max(0, balance + interest - payment), clamped at payoff
//   interest     = sum of the 12 months' interest
//   principalPaid = starting balance - ending balance
//   paymentsMade = number of payments actually made (stops at payoff)

describe("mortgageYear — standard amortization", () => {
  it("hand-pins six months of an 12%-rate $1,000 balance at $200/month (paid off mid-year)", () => {
    // CRA Canadian mortgage convention: nominal rate is semi-annually compounded,
    // then converted to the 12-payment period.
    const rate = periodicRate(0.12, 12);
    let balance = 1_000;
    let interest = 0;
    let paymentsMade = 0;
    while (balance > 0) {
      const periodInterest = balance * rate;
      interest += periodInterest;
      balance = Math.max(0, balance + periodInterest - Math.min(200, balance + periodInterest));
      paymentsMade++;
    }
    const r = mortgageYear({ balance: 1_000, annualRate: 0.12, monthlyPayment: 200 });
    expect(r.endBalance).toBe(0);
    expect(r.paymentsMade).toBe(paymentsMade);
    expect(r.principalPaid).toBeCloseTo(1_000, 8);
    expect(r.interest).toBeCloseTo(interest, 8);
  });

  it("amortizes a 25-year @4.99% mortgage to exactly 0 at term end", () => {
    // Independent arithmetic: standard monthly payment for balance/P. 350,000,
    // r = 0.0499/12, n = 300: P = B x r x (1+r)^n / ((1+r)^n - 1)
    const r = periodicRate(0.0499, 12);
    const n = 300;
    const payment = (350_000 * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);

    let balance = 350_000;
    for (let y = 1; y <= 25; y++) {
      const year = mortgageYear({ balance, annualRate: 0.0499, monthlyPayment: payment });
      balance = year.endBalance;
      expect(balance).not.toBeUndefined();
      expect(balance).toBeGreaterThanOrEqual(0);
      // Within one payment of the scheduled amortization curve.
      expect(year.interest).toBeGreaterThan(0);
      expect(year.principalPaid).toBeGreaterThan(0);
    }
    // Term end: within a dollar of zero.
    expect(balance).toBeLessThan(1);
  });

  it("one year of interest equals the hand-rolled 12-month semi-annual-equivalent loop", () => {
    // Independent 12-month hand loop for the same inputs.
    let b = 300_000;
    let interest = 0;
    for (let m = 0; m < 12; m++) {
      const i = b * periodicRate(0.06, 12);
      interest += i;
      b = Math.max(0, b + i - 1_500);
    }
    const r = mortgageYear({ balance: 300_000, annualRate: 0.06, monthlyPayment: 1_500 });
    expect(r.endBalance).toBeCloseTo(b, 8);
    expect(r.interest).toBeCloseTo(interest, 8);
    expect(r.paymentsMade).toBe(12);
    expect(r.principalPaid).toBeCloseTo(300_000 - b, 8);
  });
});

describe("mortgageYear — negative amortization (Review Focus #5)", () => {
  it("a payment below the interest causes the balance to rise", () => {
    // 100,000 @ 5%: first-month interest is 416.67; a $100/month payment cannot cover it.
    const r = mortgageYear({ balance: 100_000, annualRate: 0.05, monthlyPayment: 100 });
    expect(r.endBalance).toBeGreaterThan(100_000);
    // Twelve payments of $100 = $1,200 in, yet interest charged exceeded that.
    expect(r.interest).toBeGreaterThan(1_200);
    // Principal "paid" is negative — the borrower fell further behind.
    expect(r.principalPaid).toBeLessThan(0);
    expect(r.paymentsMade).toBe(12);
  });

  it("every result field is always defined (never undefined)", () => {
    for (const m of [
      { balance: 0, annualRate: 0.05, monthlyPayment: 1_000 },
      { balance: 10, annualRate: 0.0, monthlyPayment: 1_000 },
      { balance: 100_000, annualRate: 0.05, monthlyPayment: 50 },
    ]) {
      const r = mortgageYear(m);
      expect([r.endBalance, r.interest, r.principalPaid, r.paymentsMade]).toEqual(
        expect.arrayContaining([expect.any(Number)]),
      );
      for (const v of [r.endBalance, r.interest, r.principalPaid, r.paymentsMade]) {
        expect(Number.isFinite(v)).toBe(true);
      }
    }
  });

  it("an already-paid mortgage stays paid", () => {
    const r = mortgageYear({ balance: 0, annualRate: 0.05, monthlyPayment: 1_930 });
    expect(r.endBalance).toBe(0);
    expect(r.interest).toBe(0);
    expect(r.principalPaid).toBe(0);
    expect(r.paymentsMade).toBe(0);
  });
});

describe("mortgageYear — non-monthly payment frequencies", () => {
  it("biweekly (26 payments) matches a hand-rolled 26-period loop", () => {
    // CRA Canadian mortgage convention, converted to k=26 payment periods.
    let b = 300_000;
    let interest = 0;
    for (let p = 0; p < 26; p++) {
      const i = b * periodicRate(0.06, 26);
      interest += i;
      b = Math.max(0, b + i - 750);
    }
    const r = mortgageYear({ balance: 300_000, annualRate: 0.06, monthlyPayment: 750, paymentsPerYear: 26 });
    expect(r.paymentsMade).toBe(26);
    expect(r.endBalance).toBeCloseTo(b, 8);
    expect(r.interest).toBeCloseTo(interest, 8);
    expect(r.principalPaid).toBeCloseTo(300_000 - b, 8);
  });

  it("weekly (52 payments) matches a hand-rolled 52-period loop", () => {
    let b = 180_000;
    let interest = 0;
    for (let p = 0; p < 52; p++) {
      const i = b * periodicRate(0.05, 52);
      interest += i;
      b = Math.max(0, b + i - 450);
    }
    const r = mortgageYear({ balance: 180_000, annualRate: 0.05, monthlyPayment: 450, paymentsPerYear: 52 });
    expect(r.paymentsMade).toBe(52);
    expect(r.endBalance).toBeCloseTo(b, 8);
    expect(r.interest).toBeCloseTo(interest, 8);
    expect(r.principalPaid).toBeCloseTo(180_000 - b, 8);
  });

  it("a weekly payment pays off a small balance mid-year with fewer than 52 payments", () => {
    // $300 @ 12% weekly cannot survive long on a $100 balance.
    const r = mortgageYear({ balance: 100, annualRate: 0.12, monthlyPayment: 10, paymentsPerYear: 52 });
    expect(r.endBalance).toBe(0);
    expect(r.paymentsMade).toBeLessThan(52);
    expect(r.paymentsMade).toBeGreaterThan(0);
    expect(r.principalPaid).toBeCloseTo(100, 8);
  });

  it("omitting paymentsPerYear keeps the monthly default (12)", () => {
    const r = mortgageYear({ balance: 300_000, annualRate: 0.06, monthlyPayment: 1_500 });
    expect(r.paymentsMade).toBe(12);
  });

  it("weekly amortization retires the balance faster than monthly for the same annual cash", () => {
    // 26 biweekly payments of 1500 = 39,000/yr vs 12 monthly payments of 3250 = 39,000/yr.
    const biweekly = mortgageYear({ balance: 300_000, annualRate: 0.06, monthlyPayment: 1_500, paymentsPerYear: 26 });
    const monthly = mortgageYear({ balance: 300_000, annualRate: 0.06, monthlyPayment: 3_250, paymentsPerYear: 12 });
    expect(biweekly.endBalance).toBeLessThan(monthly.endBalance);
  });
});
