import { describe, expect, it } from "vitest";
import tablesJson from "../data/tax/ca-2026.json";
import { loadTables, type TaxYearTables } from "../src/tax/tables";
import { buildDeterministicReturns } from "../src/returns/deterministic";
import { federalTax, type IncomeForTax } from "../src/tax/federal";
import { ontarioTax } from "../src/tax/ontario";
import { simulate } from "../src/simulate";
import { validatePlan, type IncomePlan, type Plan, type Scenario } from "../src/types";

const tables: TaxYearTables = loadTables(tablesJson);
const ZERO_RETURNS = { equity: 0, bond: 0, cash: 0 };

const scenario: Scenario = {
  id: "det",
  name: "Deterministic",
  simMode: "deterministic",
  retirementAge: 65,
  returnAssumptions: ZERO_RETURNS,
  withdrawalOrder: ["tfsa", "nonreg", "rrsp"],
};

function planWith(salary: number, refund?: IncomePlan, extra: Partial<Plan> = {}): Plan {
  return {
    // 1981 + 45 = 2026, the tables' own year, so no indexation applies.
    profile: { birthYear: 1981, currentAge: 45, province: "ON", endAge: 48 },
    accounts: [],
    assets: [],
    debts: [],
    incomes: [
      { id: "salary", kind: "employment", annualAmount: salary, startAge: 45, endAge: 46, raiseRate: 0 },
      ...(refund ? [refund] : []),
    ],
    expenses: [{ id: "living", annualAmount: 30_000, startAge: 45, inflationRate: 0 }],
    savingsPolicy: [],
    // Model the CRA NOA opening limit used for the first projected year.
    rrspDeductionLimit: Math.min(0.18 * salary, tables.rrsp.annualLimit),
    ...extra,
  };
}

function run(plan: Plan) {
  return simulate(plan, scenario, buildDeterministicReturns(ZERO_RETURNS, 45, plan.profile.endAge)).years;
}

function incomeTax(employment: number, deduction: number): number {
  const income: IncomeForTax = {
    employmentIncome: employment,
    employmentRrspDeduction: deduction,
    otherTaxableIncome: 0,
    rrspWithdrawals: 0,
    pensionEligibleIncome: 0,
    capitalGains: 0,
    dividendsEligible: 0,
    age: 45,
  };
  return federalTax(income, tables).tax + ontarioTax(income, tables).total;
}

const fixedRefund: IncomePlan = {
  id: "refund",
  kind: "tax-refund",
  annualAmount: 2_000,
  startAge: 45,
  endAge: 46,
  raiseRate: 0,
};
const fullRefund: IncomePlan = {
  id: "refund",
  kind: "tax-refund",
  annualAmount: 0,
  startAge: 45,
  raiseRate: 0,
  assumeFullRrspContribution: true,
};

describe("tax refund income", () => {
  it("adds a fixed refund to cash without taxing it", () => {
    const [base] = run(planWith(80_000));
    const [withRefund] = run(planWith(80_000, fixedRefund));
    expect(withRefund!.taxRefund).toBe(2_000);
    expect(withRefund!.taxableIncome).toBe(base!.taxableIncome);
    expect(withRefund!.tax.total).toBe(base!.tax.total);
    expect(withRefund!.cashflow!.closingIdleCash - base!.cashflow!.closingIdleCash).toBeCloseTo(2_000, 2);
    expect(withRefund!.incomeBreakdown).toContainEqual(
      expect.objectContaining({ id: "refund", kind: "tax-refund", amount: 2_000 }),
    );
    expect(withRefund!.income.other).toBe(0);
  });

  it("stops a fixed refund after its end age", () => {
    const years = run(planWith(80_000, fixedRefund));
    expect(years.find((y) => y.age === 47)!.taxRefund).toBeUndefined();
  });

  it("calculates the refund from a full RRSP contribution of 18% of salary", () => {
    const [year] = run(planWith(80_000, { ...fullRefund, annualAmount: 99_999 }));
    const room = 0.18 * 80_000;
    expect(room).toBeLessThan(tables.rrsp.annualLimit);
    const expected = incomeTax(80_000, 0) - incomeTax(80_000, room);
    expect(year!.taxRefund).toBeCloseTo(expected, 2);
    expect(year!.taxRefund).toBeGreaterThan(0);
    // The refund is cash only: the year's own tax is unchanged.
    expect(year!.tax.total).toBe(run(planWith(80_000))[0]!.tax.total);
  });

  it("caps the assumed contribution at the RRSP dollar limit", () => {
    const [year] = run(planWith(300_000, fullRefund));
    const expected = incomeTax(300_000, 0) - incomeTax(300_000, tables.rrsp.annualLimit);
    expect(year!.taxRefund).toBeCloseTo(expected, 2);
  });

  it("pays nothing in years without employment income", () => {
    const years = run(planWith(80_000, fullRefund));
    expect(years.find((y) => y.age === 47)!.taxRefund).toBeUndefined();
    expect(years.find((y) => y.age === 47)!.incomeBreakdown!.some((i) => i.kind === "tax-refund")).toBe(false);
  });

  it("only counts room not already deducted through employment deposits", () => {
    const plan = planWith(80_000, fullRefund, {
      accounts: [{ id: "rrsp", type: "rrsp", balance: 0, assetMix: { equity: 0, bond: 0, cash: 1 } }],
    });
    plan.incomes[0]!.employmentContribution = {
      accountId: "rrsp",
      personal: { mode: "fixed", value: 5_000 },
      company: { mode: "fixed", value: 0 },
    };
    const [year] = run(plan);
    const room = 0.18 * 80_000;
    const expected = incomeTax(80_000, 5_000) - incomeTax(80_000, room);
    expect(year!.taxRefund).toBeCloseTo(expected, 2);
  });

  it("counts several full-RRSP refunds only once and warns", () => {
    const plan = planWith(80_000, fullRefund);
    plan.incomes.push({ ...fullRefund, id: "refund-2" });
    const [single] = run(planWith(80_000, fullRefund));
    const [year] = run(plan);
    expect(year!.taxRefund).toBe(single!.taxRefund);
    expect(year!.warnings.some((w) => w.includes("refund-2"))).toBe(true);
  });

  it("leaves results without refunds unchanged in shape", () => {
    expect(run(planWith(80_000)).every((y) => !("taxRefund" in y))).toBe(true);
  });

  it("rejects the full-RRSP flag on other income kinds", () => {
    const plan = planWith(80_000);
    plan.incomes[0]!.assumeFullRrspContribution = true;
    expect(validatePlan(plan).some((e) => e.includes("assumeFullRrspContribution"))).toBe(true);
    expect(validatePlan(planWith(80_000, fullRefund))).toEqual([]);
  });
});
