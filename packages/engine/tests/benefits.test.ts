import { describe, expect, it } from "vitest";
import tablesJson from "../data/tax/ca-2026.json";
import { loadTables, type TaxYearTables } from "../src/tax/tables";
import { buildDeterministicReturns } from "../src/returns/deterministic";
import { simulate } from "../src/simulate";
import { makePlan } from "./fixtures";
import type { BenefitSettings, Plan, Scenario } from "../src/types";

const tables: TaxYearTables = loadTables(tablesJson);
const ZERO = { equity: 0, bond: 0, cash: 0 };

/**
 * Hand formula for GIS at income `I` (OAS Act s. 12 and s. 12.1, Oct-Dec 2026 constants):
 * base = max(0, 11,542.80 - 0.5 I), top-up = max(0, 2,124 - 0.25 max(0, I - 2,000)).
 */
const gisForIncome = (income: number) =>
  Math.max(0, tables.gis.annualMaxSingle - tables.gis.topUp.annualMax - tables.gis.taperRate * income) +
  Math.max(
    0,
    tables.gis.topUp.annualMax -
      tables.gis.topUp.reductionRate * Math.max(0, income - tables.gis.topUp.incomeExemption),
  );

/** Retirement-horizon plan: CPP+OAS from 65, trimmed expenses, healthy RRSP. */
function seniorPlan(): Plan {
  const p = makePlan();
  p.profile.currentAge = 60;
  p.profile.endAge = 70;
  p.incomes = [
    { id: "cpp", kind: "cpp", annualAmount: 8000, startAge: 65, raiseRate: 0 },
    { id: "oas", kind: "oas", annualAmount: 8000, startAge: 65, raiseRate: 0 },
  ];
  for (const e of p.expenses) {
    e.annualAmount = 30_000;
    e.inflationRate = 0;
  }
  p.savingsPolicy = [];
  return p;
}

function scenario(overrides: Partial<Scenario> = {}): Scenario {
  return {
    id: "s",
    name: "S",
    simMode: "deterministic",
    retirementAge: 60,
    returnAssumptions: ZERO,
    withdrawalOrder: ["tfsa", "nonreg", "rrsp"],
    ...overrides,
  };
}

const run = (plan: Plan, s: Scenario) =>
  simulate(plan, s, buildDeterministicReturns(ZERO, plan.profile.currentAge, plan.profile.endAge), tables);

describe("benefit settings gating", () => {
  it("absent benefits is exactly legacy (CPP/OAS received, GIS computed)", () => {
    const legacy = run(seniorPlan(), scenario());
    const explicit = run(seniorPlan(), scenario({ benefits: { cpp: true, oas: true, gis: true } }));
    expect(legacy).toEqual(explicit); // absent = all-true, byte-identical
    const y66 = legacy.years.find((y) => y.age === 66)!;
    expect(y66.income.cpp).toBe(8000);
    expect(y66.income.oas).toBe(8000);
    expect(y66.income.gis).toBeGreaterThan(0); // RRSP draws taper GIS but do not eliminate it (legacy math)
  });

  it("cpp:false zeroes configured CPP streams and invents nothing (no other-income leak)", () => {
    const out = run(seniorPlan(), scenario({ benefits: { cpp: false, oas: true, gis: true } }));
    for (const y of out.years) {
      expect(y.income.cpp).toBe(0);
      expect(y.income.other).toBe(0); // gated streams are NOT reclassified as other income
    }
    const y66 = out.years.find((y) => y.age === 66)!;
    expect(y66.income.oas).toBe(8000); // oas untouched
    expect(y66.events).not.toContain("cpp-start");
  });

  it("oas:false zeroes OAS and the recovery tax self-zeroes (clawback is capped at OAS received)", () => {
    // Force a high-taxable year so the clawback formula would be nonzero if applied.
    const p = seniorPlan();
    p.accounts = [{ id: "rrsp-1", type: "rrsp", balance: 900_000, assetMix: { equity: 1, bond: 0, cash: 0 } }];
    for (const e of p.expenses) e.annualAmount = 80_000;
    const out = run(p, scenario({ benefits: { cpp: true, oas: false, gis: true } }));
    const y66 = out.years.find((y) => y.age === 66)!;
    expect(y66.income.oas).toBe(0);
    expect(y66.income.gis).toBe(0); // GIS requires OAS — forced off, not tapered to zero
    expect(y66.tax.oasClawback).toBe(0); // no OAS received -> nothing to recover
    expect(y66.taxableIncome).toBeGreaterThan(90_000); // clawback threshold crossed, yet zero clawback
  });

  it("gis:false turns GIS off even when OAS is received and income is low", () => {
    const p = seniorPlan();
    p.accounts = [{ id: "tfsa-1", type: "tfsa", balance: 300_000, assetMix: { equity: 1, bond: 0, cash: 0 } }];
    const off = run(p, scenario({ benefits: { cpp: false, oas: true, gis: false } }));
    const on = run(p, scenario({ benefits: { cpp: false, oas: true, gis: true } }));
    const y66off = off.years.find((y) => y.age === 66)!;
    const y66on = on.years.find((y) => y.age === 66)!;
    expect(y66on.income.gis).toBeGreaterThan(0); // TFSA withdrawals invisible to GIS -> full GIS
    expect(y66off.income.gis).toBe(0); // user-declared off, not tapered
    expect(y66off.income.oas).toBe(8000); // OAS still received
  });

  describe("prior-year realized gains in GIS income", () => {
    const OAS = 8000;
    const gainsPlan = (setup: (p: Plan) => void): Plan => {
      const p = seniorPlan();
      p.profile.currentAge = 64;
      p.profile.endAge = 68;
      p.incomes = [{ id: "oas", kind: "oas", annualAmount: OAS, startAge: 65, raiseRate: 0 }];
      p.expenses = [];
      p.accounts = [];
      p.assets = [
        {
          id: "other",
          kind: "other",
          name: "Other",
          value: 100_000,
          appreciationRate: 0.2,
          sellEvent: { age: 65, costsPct: 0 },
        },
      ];
      setup(p);
      return p;
    };
    const gisAt = (out: ReturnType<typeof run>, age: number) => out.years.find((y) => y.age === age)!.income.gis;
    /** Taxable capital gain realized in `age` = taxable income less the OAS that is the only other income. */
    const taxableGainAt = (out: ReturnType<typeof run>, age: number) =>
      out.years.find((y) => y.age === age)!.taxableIncome - OAS;

    it("counts an asset sale's taxable gain in the next year's GIS income", () => {
      const out = run(
        gainsPlan(() => {}),
        scenario(),
      );
      // $100,000 -> $120,000: $20,000 gain, $10,000 taxable at 50% inclusion.
      expect(taxableGainAt(out, 65)).toBeCloseTo(10_000, 2);
      expect(gisAt(out, 65)).toBeCloseTo(tables.gis.annualMaxSingle, 2); // no prior-year income yet
      // I = 10,000: base 11,542.80 - 5,000 = 6,542.80, top-up 2,124 - 0.25 x 8,000 = 124 -> 6,666.80.
      expect(gisAt(out, 66)).toBeCloseTo(6_666.8, 2);
      expect(gisAt(out, 67)).toBeCloseTo(tables.gis.annualMaxSingle, 2); // one-year effect
    });

    it("combines sale gains with non-registered draw gains on the taxable basis", () => {
      const out = run(
        gainsPlan((p) => {
          p.accounts = [
            {
              id: "nr",
              type: "nonreg",
              balance: 100_000,
              bookValue: 50_000,
              assetMix: { equity: 0, bond: 0, cash: 1 },
            },
          ];
          p.expenses = [{ id: "life", annualAmount: 30_000, startAge: 64, inflationRate: 0 }];
        }),
        scenario(),
      );
      const taxable = taxableGainAt(out, 65);
      expect(out.years.find((y) => y.age === 65)!.withdrawals.nonreg).toBeGreaterThan(0);
      expect(taxable).toBeGreaterThan(10_000); // sale gain plus a positive draw gain
      // The reported taxable income is rounded to cents, so allow a cent.
      expect(gisAt(out, 66)).toBeCloseTo(gisForIncome(taxable), 1);
    });

    it("nets draw losses against sale gains in the same year and floors the GIS gain at zero", () => {
      const out = run(
        gainsPlan((p) => {
          p.accounts = [
            {
              id: "nr",
              type: "nonreg",
              balance: 100_000,
              bookValue: 400_000,
              assetMix: { equity: 0, bond: 0, cash: 1 },
            },
          ];
          p.expenses = [{ id: "life", annualAmount: 30_000, startAge: 64, inflationRate: 0 }];
        }),
        scenario(),
      );
      expect(out.years.find((y) => y.age === 65)!.withdrawals.nonreg).toBeGreaterThan(0);
      expect(taxableGainAt(out, 65)).toBe(0); // loss exceeds the sale gain: nothing taxable, nothing carried
      expect(gisAt(out, 66)).toBeCloseTo(tables.gis.annualMaxSingle, 2);
    });
  });

  it.each(["missing", "zero", "deferred"] as const)("requires positive current-year OAS for GIS (%s OAS)", (oas) => {
    const p = seniorPlan();
    p.expenses = [];
    p.debts = []; // mortgage payments would force large RRSP draws whose prior-year income zeroes GIS
    p.incomes =
      oas === "missing"
        ? []
        : [
            {
              id: "oas",
              kind: "oas",
              annualAmount: oas === "zero" ? 0 : 8000,
              startAge: oas === "zero" ? 65 : 70,
              raiseRate: 0,
            },
          ];

    const seniorYears = run(p, scenario()).years.filter((year) => year.age >= 65);
    for (const year of seniorYears) {
      if (oas === "deferred" && year.age === 70) {
        expect(year.income.oas).toBe(8000);
        expect(year.income.gis).toBeGreaterThan(0);
      } else {
        expect(year.income.oas).toBe(0);
        expect(year.income.gis).toBe(0);
      }
    }
  });

  it("the GIS-OAS gate holds before 65 and across flags; validation rejects malformed settings", () => {
    expect(() => run(seniorPlan(), scenario({ benefits: { cpp: false } as unknown as BenefitSettings }))).toThrow(
      /exactly the boolean flags/,
    );
    expect(() => run(seniorPlan(), scenario({ withdrawalStrategy: "greedy" as "manual" }))).toThrow(
      /"manual" or "tax-minimizing"/,
    );
  });
});
