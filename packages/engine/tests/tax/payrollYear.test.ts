import { describe, expect, it } from "vitest";
import tablesJson from "../../data/tax/ca-2026.json";
import { annualPayroll, payrollTablesForYear } from "../../src/tax/payroll";
import { loadTables } from "../../src/tax/tables";

const tables = loadTables(tablesJson);

describe("payrollTablesForYear", () => {
  it("uses published 2026 and 2027 ceilings and rates, then holds 2027 flat", () => {
    // Official CRA CPP, CPP2 and EI tables; URLs and values are recorded in benefits/SOURCES.md.
    const base = tables.payroll!;
    expect(payrollTablesForYear(base, 2026)).toMatchObject({
      cppFirstCeiling: 74_600,
      cppSecondCeiling: 85_000,
      eiInsurableCeiling: 68_900,
      cppBaseRate: 0.0495,
      cppAdditionalRate: 0.01,
      eiRate: 0.0163,
    });
    const nextYear = payrollTablesForYear(base, 2027);
    expect(nextYear).toMatchObject({
      cppFirstCeiling: 76_700,
      cppSecondCeiling: 87_400,
      eiInsurableCeiling: 70_800,
      cppBaseRate: 0.0475,
      cppAdditionalRate: 0.01,
      eiRate: 0.0164,
    });
    expect(payrollTablesForYear(base, 2035)).toEqual(nextYear);
  });

  it("uses each year's ceilings and rates for base CPP credit, enhanced CPP deduction, and EI", () => {
    // CRA 2026/2027 published maximum contribution figures; source URLs are in benefits/SOURCES.md.
    const payrollSettings = { cpp: true, ei: true, cppOptOut65to69: false };
    const warnings: string[] = [];
    const py26 = annualPayroll(100_000, 0, 40, payrollSettings, payrollTablesForYear(tables.payroll!, 2026), warnings);
    const py27 = annualPayroll(100_000, 0, 40, payrollSettings, payrollTablesForYear(tables.payroll!, 2027), warnings);
    expect(py26.cppBase).toBeCloseTo(3_519.45, 2);
    expect(py26.cppAdditional).toBeCloseTo(711, 2);
    expect(py26.ei).toBeCloseTo(1_123.07, 2);
    expect(py27.cppBase).toBe(3_477);
    expect(py27.cppAdditional).toBe(732);
    expect(py27.enhancedCppDeduction).toBe(1_160); // First additional CPP plus CPP2.
    expect(py27.ei).toBe(1_161.12);
  });
});
