import { describe, expect, it } from "vitest";
import tablesJson from "../../data/tax/ca-2026.json";
import { loadTables, type TaxYearTables } from "../../src/tax/tables";
import {
  DEFAULT_RRIF_CONVERSION_AGE,
  MIN_RRIF_CONVERSION_AGE,
  isRrifYear,
  rrifFactor,
  rrifMinimum,
} from "../../src/benefits/rrif";

const tables: TaxYearTables = loadTables(tablesJson);

// Sources (see data/tax/SOURCES.md):
//   CRA prescribed-factor chart, "All other RRIFs": 71 -> 5.28%, 80 -> 6.82%, 90 -> 11.92%,
//   94 -> 18.79%, 95+ -> 20%. For an annuitant under 71 at Jan 1 the factor is 1 / (90 - age)
//   (IC78-18R7 para. 14). The minimum is the fund's value at the start of the year times the
//   factor for the age at Jan 1 (CRA "Receiving income from a RRIF"); there is none in the
//   year the RRIF is established (IC78-18R7 para. 10), so it starts the year after conversion.

describe("rrifFactor", () => {
  it("rejects fractional or negative ages", () => {
    expect(() => rrifFactor(71.5, tables)).toThrow(/integer/i);
    expect(() => rrifFactor(94.999, tables)).toThrow(/integer/i);
    expect(() => rrifFactor(-1, tables)).toThrow(/integer/i);
  });

  it("uses 1 / (90 - age) at 70 and younger", () => {
    expect(rrifFactor(70, tables)).toBeCloseTo(1 / 20, 12);
    expect(rrifFactor(65, tables)).toBeCloseTo(1 / 25, 12);
    expect(rrifFactor(55, tables)).toBeCloseTo(1 / 35, 12);
    expect(rrifFactor(0, tables)).toBeCloseTo(1 / 90, 12);
  });

  it("pins the official age-71 and age-80 factors", () => {
    expect(rrifFactor(71, tables)).toBe(0.0528);
    expect(rrifFactor(80, tables)).toBe(0.0682);
  });

  it("pins official high-age factors and the age-95 cap, which holds for every later age", () => {
    expect(rrifFactor(90, tables)).toBe(0.1192);
    expect(rrifFactor(94, tables)).toBe(0.1879);
    expect(rrifFactor(95, tables)).toBe(0.2);
    expect(rrifFactor(96, tables)).toBe(0.2);
    expect(rrifFactor(104, tables)).toBe(0.2);
  });

  it("matches CRA's complete All other RRIFs schedule", () => {
    const factors = [
      0.0528, 0.054, 0.0553, 0.0567, 0.0582, 0.0598, 0.0617, 0.0636, 0.0658, 0.0682, 0.0708, 0.0738, 0.0771, 0.0808,
      0.0851, 0.0899, 0.0955, 0.1021, 0.1099, 0.1192, 0.1306, 0.1449, 0.1634, 0.1879,
    ];
    for (let i = 0; i < factors.length; i++) {
      expect(rrifFactor(71 + i, tables)).toBe(factors[i]);
    }
  });

  it("throws rather than guessing when a hand-built table lacks an age", () => {
    const gap: TaxYearTables = {
      ...tables,
      rrif: { ...tables.rrif, minimumFactors: tables.rrif.minimumFactors.filter((f) => f.age !== 80) },
    };
    expect(() => rrifFactor(80, gap)).toThrow(/no RRIF factor for age 80/);
    const noCap: TaxYearTables = {
      ...tables,
      rrif: { ...tables.rrif, minimumFactors: tables.rrif.minimumFactors.filter((f) => f.age !== 95) },
    };
    expect(() => rrifFactor(97, noCap)).toThrow(/age-95/);
  });

  it("is non-decreasing in age from 55 to 120", () => {
    let prev = 0;
    for (let age = 55; age <= 120; age++) {
      const f = rrifFactor(age, tables);
      expect(f).toBeGreaterThanOrEqual(prev);
      prev = f;
    }
  });
});

describe("rrifMinimum — opening balance x factor for the age at January 1", () => {
  it("pins the age-71 factor at 5.28%", () => {
    // 5.28% x 400,000 = 21,120
    expect(rrifMinimum(400_000, 71, tables)).toEqual({ minimum: 21_120, factor: 0.0528 });
  });

  it("pins the age-80 factor at 6.82%", () => {
    expect(rrifMinimum(250_000, 80, tables)).toEqual({ minimum: 17_050, factor: 0.0682 });
  });

  it("uses 1/(90 - age) for an RRIF opened early (age 60 at Jan 1)", () => {
    // 1/30 x 300,000 = 10,000
    const r = rrifMinimum(300_000, 60, tables);
    expect(r.factor).toBeCloseTo(1 / 30, 12);
    expect(r.minimum).toBeCloseTo(10_000, 8);
  });

  it("applies the age-95 cap", () => {
    expect(rrifMinimum(200_000, 95, tables)).toEqual({ minimum: 40_000, factor: 0.2 });
    expect(rrifMinimum(100_000, 104, tables)).toEqual({ minimum: 20_000, factor: 0.2 });
  });

  it("never exceeds the opening balance", () => {
    expect(rrifMinimum(0, 75, tables)).toEqual({ minimum: 0, factor: 0.0582 });
    const r = rrifMinimum(123_456.78, 85, tables);
    expect(r.minimum).toBeCloseTo(0.0851 * 123_456.78, 8);
    expect(r.minimum).toBeLessThanOrEqual(123_456.78);
  });

  it("rejects a fractional age", () => {
    expect(() => rrifMinimum(100_000, 71.5, tables)).toThrow(/integer/i);
  });
});

describe("isRrifYear — conversion at year end, first minimum the year after", () => {
  it("exposes the plan defaults", () => {
    expect(DEFAULT_RRIF_CONVERSION_AGE).toBe(71);
    expect(MIN_RRIF_CONVERSION_AGE).toBe(55);
  });

  it("default conversion age 71: no minimum at 71, first at 72 using the age-71 factor", () => {
    expect(isRrifYear(70, 71)).toBe(false);
    expect(isRrifYear(71, 71)).toBe(false);
    expect(isRrifYear(72, 71)).toBe(true);
    // age attained 72 -> age at Jan 1 is 71 -> factor 5.28%
    expect(rrifMinimum(100_000, 72 - 1, tables).factor).toBe(0.0528);
  });

  it("early conversion at 60: first minimum at 61 with factor 1/(90 - 60)", () => {
    expect(isRrifYear(60, 60)).toBe(false);
    expect(isRrifYear(61, 60)).toBe(true);
    expect(rrifMinimum(90_000, 61 - 1, tables).minimum).toBeCloseTo(3_000, 8);
  });

  it("a plan already past the conversion age is an RRIF from the first year", () => {
    expect(isRrifYear(68, 65)).toBe(true);
  });
});
