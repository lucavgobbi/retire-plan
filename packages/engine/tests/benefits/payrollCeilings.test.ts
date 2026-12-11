import { describe, expect, it } from "vitest";
import { cppOasData, payrollCeilingsFor, payrollRatesFor, type CppOasData } from "../../src/benefits/cppOasData";
import { oasForAge } from "../../src/benefits/oas";
import tablesJson from "../../data/tax/ca-2026.json";
import { loadTables } from "../../src/tax/tables";

// Sources (see data/benefits/SOURCES.md):
//   CRA CPP contribution page: YMPE 2026 74,600, 2027 76,700. CRA CPP2 page: YAMPE 2026 85,000, 2027 87,400.
//   CRA EI premium page: MIE 2026 68,900, 2027 70,800.
//   CPP Act s. 18(3): the YMPE never falls below the previous year's, so later years hold the last value.

describe("payrollCeilingsFor", () => {
  it("returns the published values for 2026 and 2027", () => {
    expect(payrollCeilingsFor(2026)).toEqual({ ympe: 74_600, yampe: 85_000, eiMie: 68_900 });
    expect(payrollCeilingsFor(2027)).toEqual({ ympe: 76_700, yampe: 87_400, eiMie: 70_800 });
  });

  it("holds the last published values flat from 2028 on", () => {
    expect(payrollCeilingsFor(2028)).toEqual(payrollCeilingsFor(2027));
    expect(payrollCeilingsFor(2060)).toEqual(payrollCeilingsFor(2027));
  });

  it("uses the first entry of each series before it starts", () => {
    const early = payrollCeilingsFor(2000);
    expect(early.ympe).toBe(37_600);
    expect(early.yampe).toBe(73_200);
    expect(early.eiMie).toBe(68_900);
  });

  it("accepts a custom data set", () => {
    const data: CppOasData = {
      ...cppOasData,
      ympe: { 2030: 90_000 },
      yampe: { 2030: 100_000 },
      eiMie: { 2030: 80_000 },
    };
    expect(payrollCeilingsFor(2035, data)).toEqual({ ympe: 90_000, yampe: 100_000, eiMie: 80_000 });
  });
});

// Rates (CRA CPP contribution page, EI premium page, CPP Act s. 8 / s. 10 and EI Act s. 66 schedule):
//   CPP base 4.95% (2026), 4.75% (2027); first additional 1.00% both years (combined 5.95% / 5.75%);
//   EI employee rate 1.63% (2026), 1.64% (2027).
describe("payrollRatesFor", () => {
  it("returns the published rates for 2026 and 2027", () => {
    expect(payrollRatesFor(2026)).toEqual({ cppBaseRate: 0.0495, cppFirstAdditionalRate: 0.01, eiRate: 0.0163 });
    expect(payrollRatesFor(2027)).toEqual({ cppBaseRate: 0.0475, cppFirstAdditionalRate: 0.01, eiRate: 0.0164 });
  });

  it("the 2027 combined CPP rate is 5.75% (4.75% base plus 1% first additional)", () => {
    const r = payrollRatesFor(2027);
    expect(r.cppBaseRate + r.cppFirstAdditionalRate).toBeCloseTo(0.0575, 12);
  });

  it("holds the latest published rates flat after 2027 and uses the first entry before 2026", () => {
    expect(payrollRatesFor(2028)).toEqual(payrollRatesFor(2027));
    expect(payrollRatesFor(2060)).toEqual(payrollRatesFor(2027));
    expect(payrollRatesFor(2020)).toEqual(payrollRatesFor(2026));
  });

  it("accepts a custom data set", () => {
    const data: CppOasData = {
      ...cppOasData,
      cppBaseRate: { 2030: 0.05 },
      cppFirstAdditionalRate: { 2030: 0.02 },
      eiRate: { 2030: 0.02 },
    };
    expect(payrollRatesFor(2040, data)).toEqual({ cppBaseRate: 0.05, cppFirstAdditionalRate: 0.02, eiRate: 0.02 });
  });
});

describe("oasForAge — 10% increase from age 75", () => {
  const tables = loadTables(tablesJson);
  // 762.50 x 12 = 9,150.00 (65-74); 838.75 x 12 = 10,065.00 (75+): ratio exactly 1.10
  // (Service Canada OAS payments page, Oct-Dec 2026).
  it("leaves amounts unchanged below 75", () => {
    expect(oasForAge(65, 9_150, tables)).toBe(9_150);
    expect(oasForAge(74, 9_150, tables)).toBe(9_150);
  });

  it("adds 10% at 75 and later, rounded to cents", () => {
    expect(oasForAge(75, 9_150, tables)).toBe(10_065);
    expect(oasForAge(90, 9_150, tables)).toBe(10_065);
    expect(oasForAge(75, 1_234.56, tables)).toBe(1_358.02);
    expect(oasForAge(80, 0, tables)).toBe(0);
  });
});
