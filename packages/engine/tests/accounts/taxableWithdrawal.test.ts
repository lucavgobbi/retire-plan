import { describe, expect, it } from "vitest";
import { solveTaxableWithdrawal } from "../../src/accounts/taxableWithdrawal";

/** Flat-rate stand-in for the year's tax: `rate` on each gross dollar drawn. */
const flat = (rate: number, taxBefore = 1_000) => ({
  taxBefore,
  taxAfter: (gross: number) => taxBefore + rate * gross,
});

describe("solveTaxableWithdrawal", () => {
  it("returns the smallest whole-cent draw whose net proceeds cover the need", () => {
    const { draw, netProceeds } = solveTaxableWithdrawal({ need: 7_000, available: 100_000, ...flat(0.3) });
    expect(draw).toBe(10_000); // 10,000 x 0.7 = 7,000
    expect(netProceeds).toBeCloseTo(7_000, 8);

    const odd = solveTaxableWithdrawal({ need: 1_000.01, available: 100_000, ...flat(0.3) });
    expect(odd.draw * 100).toBeCloseTo(Math.round(odd.draw * 100), 6); // whole cents
    expect(odd.netProceeds).toBeGreaterThanOrEqual(1_000.01 - 1e-7);
    // One cent less would fall short.
    expect((odd.draw - 0.01) * 0.7).toBeLessThan(1_000.01);
  });

  it("draws the whole balance when even that cannot cover the need", () => {
    const { draw, netProceeds } = solveTaxableWithdrawal({ need: 50_000, available: 20_000, ...flat(0.2) });
    expect(draw).toBe(20_000);
    expect(netProceeds).toBeCloseTo(16_000, 8);
  });

  it("covers the need exactly at a balance that is not a whole number of cents", () => {
    const { draw } = solveTaxableWithdrawal({ need: 99.995, available: 99.995, ...flat(0) });
    expect(draw).toBe(99.995);
  });

  it("handles a realized loss that lowers tax on earlier gains as the draw grows", () => {
    // Tax falls by 40 cents per gross dollar until it hits zero, so net proceeds rise faster than the draw.
    const taxBefore = 500;
    const taxAfter = (gross: number) => Math.max(0, taxBefore - 0.4 * gross);
    const { draw, netProceeds } = solveTaxableWithdrawal({ need: 700, available: 5_000, taxBefore, taxAfter });
    expect(netProceeds).toBeGreaterThanOrEqual(700 - 1e-7);
    expect(draw).toBeLessThan(700);
    const netAt = (gross: number) => gross - (taxAfter(gross) - taxBefore);
    expect(netAt(draw - 0.01)).toBeLessThan(700 - 1e-7); // one cent less would fall short
  });
});
