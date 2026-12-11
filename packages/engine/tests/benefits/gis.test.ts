import { describe, expect, it } from "vitest";
import tablesJson from "../../data/tax/ca-2026.json";
import { loadTables, type TaxYearTables } from "../../src/tax/tables";
import { gisAnnual, type GisIncomeSources } from "../../src/benefits/gis";

const tables: TaxYearTables = loadTables(tablesJson);

// Reference constants (Oct-Dec 2026 quarter, latest published; sources in data/tax/SOURCES.md):
//   ESDC quarterly Table 5: GIS single maximum 1,138.90 / month = 13,666.80 / year (includes the top-up);
//   OAS Act s. 12.1 top-up: A = 177.00 / month = 2,124.00 / year, income exemption 2,000, 25 cents per $.
//   Base supplement = 13,666.80 - 2,124.00 = 11,542.80, reduced 50 cents per $ of GIS income (s. 12).
//   Employment: first 5,000 exempt, 50% of 5,000-15,000 exempt (OAS Act s. 2 "income" (b.1); Table 5 note 6).
//   GIS income = cpp + rrspRrifWithdrawals + otherTaxableIncome + counted employment; TFSA excluded.
//   GIS = base + topUp where
//     base  = max(0, 11,542.80 - 0.5 x I)
//     topUp = max(0, 2,124.00 - 0.25 x max(0, I - 2,000))

function sources(overrides: Partial<GisIncomeSources> = {}): GisIncomeSources {
  return {
    cpp: 0,
    rrspRrifWithdrawals: 0,
    employmentIncome: 0,
    otherTaxableIncome: 0,
    tfsaWithdrawals: 0,
    ...overrides,
  };
}

describe("gisAnnual — latest-quarter maximum and top-up taper", () => {
  it("no other income at 65+ returns the full maximum, including the top-up", () => {
    expect(gisAnnual(66, sources(), tables)).toBeCloseTo(13_666.8, 4);
    expect(gisAnnual(85, sources(), tables)).toBeCloseTo(13_666.8, 4);
  });

  it("GIS at exactly age 65 is payable, at 64 it is not", () => {
    expect(gisAnnual(65, sources(), tables)).toBeCloseTo(13_666.8, 4);
    expect(gisAnnual(64, sources(), tables)).toBe(0);
    expect(gisAnnual(64, sources({ rrspRrifWithdrawals: 10_000 }), tables)).toBe(0);
  });

  it("the first $2,000 of income costs 50 cents per dollar (top-up exempt)", () => {
    // I = 2,000: base 11,542.80 - 1,000 = 10,542.80; top-up still full 2,124 -> 12,666.80
    expect(gisAnnual(70, sources({ rrspRrifWithdrawals: 2_000 }), tables)).toBeCloseTo(12_666.8, 4);
  });

  it("between $2,000 and the top-up cut-off the loss is 75 cents per dollar", () => {
    const a = gisAnnual(70, sources({ rrspRrifWithdrawals: 5_000 }), tables);
    const b = gisAnnual(70, sources({ rrspRrifWithdrawals: 5_001 }), tables);
    expect(a - b).toBeCloseTo(0.75, 8);
    // I = 5,000: base 9,042.80, top-up 2,124 - 0.25 x 3,000 = 1,374 -> 10,416.80
    expect(a).toBeCloseTo(10_416.8, 4);
  });

  it("the top-up ends at the published $10,496 cut-off", () => {
    // I = 10,496: base 11,542.80 - 5,248 = 6,294.80; top-up 2,124 - 0.25 x 8,496 = 0
    expect(gisAnnual(70, sources({ rrspRrifWithdrawals: 10_496 }), tables)).toBeCloseTo(6_294.8, 4);
  });

  it("above the top-up cut-off the taper is exactly 50 cents per dollar", () => {
    expect(gisAnnual(70, sources({ rrspRrifWithdrawals: 12_000 }), tables)).toBeCloseTo(5_542.8, 4);
    const a = gisAnnual(70, sources({ rrspRrifWithdrawals: 12_000 }), tables);
    const b = gisAnnual(70, sources({ rrspRrifWithdrawals: 12_001 }), tables);
    expect(a - b).toBeCloseTo(0.5, 8);
  });

  it("is zero from I = 23,085.60 (derived cut-off) and floors at zero beyond", () => {
    expect(gisAnnual(70, sources({ rrspRrifWithdrawals: 23_085.6 }), tables)).toBeCloseTo(0, 6);
    expect(gisAnnual(66, sources({ otherTaxableIncome: 40_000 }), tables)).toBe(0);
  });

  it("combines taxable sources before tapering", () => {
    // cpp 8,000 + RRIF 6,000 + other 2,000 = 16,000 -> 11,542.80 - 8,000 = 3,542.80, no top-up
    expect(
      gisAnnual(68, sources({ cpp: 8_000, rrspRrifWithdrawals: 6_000, otherTaxableIncome: 2_000 }), tables),
    ).toBeCloseTo(3_542.8, 4);
  });

  it("a TFSA withdrawal leaves GIS untouched (Review Focus #1)", () => {
    expect(gisAnnual(70, sources({ tfsaWithdrawals: 10_000 }), tables)).toBeCloseTo(13_666.8, 4);
  });
});

describe("gisAnnual — two-tier employment exemption (OAS Act s. 2 income (b.1))", () => {
  it("employment up to $5,000 is fully exempt", () => {
    expect(gisAnnual(66, sources({ employmentIncome: 5_000 }), tables)).toBeCloseTo(13_666.8, 4);
    expect(gisAnnual(66, sources({ employmentIncome: 4_000 }), tables)).toBeCloseTo(13_666.8, 4);
  });

  it("between $5,000 and $15,000 only half counts", () => {
    // employment 15,000 -> counted 5,000 -> I = 5,000 -> 10,416.80 (same as 5,000 of other income)
    expect(gisAnnual(66, sources({ employmentIncome: 15_000 }), tables)).toBeCloseTo(10_416.8, 4);
    // employment 9,000 -> counted 2,000 -> 12,666.80
    expect(gisAnnual(66, sources({ employmentIncome: 9_000 }), tables)).toBeCloseTo(12_666.8, 4);
  });

  it("above $15,000 the exemption is a flat $10,000", () => {
    // employment 25,000 -> counted 15,000 -> base 11,542.80 - 7,500 = 4,042.80, no top-up
    expect(gisAnnual(66, sources({ employmentIncome: 25_000 }), tables)).toBeCloseTo(4_042.8, 4);
  });

  it("employment and other income add up before the taper", () => {
    // employment 15,000 (counted 5,000) + RRIF 7,000 = 12,000 -> 5,542.80
    expect(gisAnnual(66, sources({ employmentIncome: 15_000, rrspRrifWithdrawals: 7_000 }), tables)).toBeCloseTo(
      5_542.8,
      4,
    );
  });
});
