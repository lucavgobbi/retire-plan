import { describe, expect, it } from "vitest";
import tablesJson from "../data/tax/ca-2026.json";
import { applyIndexation, loadTables, type TaxYearTables } from "../src/tax/tables";
import { federalTax, taxableIncome, type IncomeForTax } from "../src/tax/federal";
import { ontarioTax } from "../src/tax/ontario";
import { oasClawback } from "../src/tax/oasClawback";
import { gisAnnual } from "../src/benefits/gis";
import { mortgageYear } from "../src/mortgage";
import { buildDeterministicReturns } from "../src/returns/deterministic";
import { runMonteCarlo } from "../src/returns/montecarlo";
import { simulate } from "../src/simulate";
import { makePlan } from "./fixtures";
import type { Plan, ReturnSeries, Scenario, YearResult } from "../src/types";
import type { AccountPlan } from "../src/types";

const tables: TaxYearTables = loadTables(tablesJson);

const ZERO_RETURNS = { equity: 0, bond: 0, cash: 0 };
const MIXED_RETURNS = { equity: 0.06, bond: 0.03, cash: 0.02 };

function detScenario(retirementAge: number, returns = ZERO_RETURNS): Scenario {
  return {
    id: "det",
    name: "Deterministic",
    simMode: "deterministic",
    retirementAge,
    returnAssumptions: returns,
    withdrawalOrder: ["tfsa", "nonreg", "rrsp"],
  };
}

function detReturns(startAge: number, endAge: number, assumptions = ZERO_RETURNS): ReturnSeries {
  return buildDeterministicReturns(assumptions, startAge, endAge);
}

/** Clone of makePlan with surgical edits applied. */
function plan(edit: (p: Plan) => void): Plan {
  const p = makePlan();
  edit(p);
  return p;
}

/** Combined 2026 tax on an income shape (the already-tested unit engines). */
function combinedTax(
  income: IncomeForTax,
  taxTables: TaxYearTables = tables,
): {
  federal: number;
  provincial: number;
  surtax: number;
  oasClawback: number;
  total: number;
} {
  const fed = federalTax(income, taxTables);
  const ont = ontarioTax(income, taxTables);
  const taxable = taxableIncome(income);
  // Matches the stepper contract: the OAS recovery tax applies only at 65+.
  const claw = income.age >= 65 ? oasClawback(taxable, taxTables) : 0;
  const total = fed.tax + ont.total + claw;
  return { federal: fed.tax, provincial: ont.tax, surtax: ont.surtax, oasClawback: claw, total };
}

function initialBalances(p: Plan): YearResult["balances"] {
  const bal = { tfsa: 0, rrsp: 0, nonreg: 0, cash: 0, home: 0, debt: 0, otherAssets: 0 };
  for (const a of p.accounts) bal[a.type] += a.balance;
  for (const asset of p.assets) {
    if (asset.kind === "primary-home") bal.home += asset.value;
    else bal.otherAssets += asset.value;
  }
  const m = p.debts[0];
  if (m) bal.debt = m.balance;
  return bal;
}

/**
 * Solvent variant of the golden fixture: verified economics (see ledger rulings) —
 * cpp+oas from 65, expenses at 1% inflation trimmed to 45k so taxed RRSP draws can
 * fund the 45→95 horizon at the 6/3/2 return mix.
 */
function healthyPlan(): Plan {
  const p = makePlan();
  p.incomes.push(
    { id: "cpp", kind: "cpp", annualAmount: 8_000, startAge: 65, raiseRate: 0.02 },
    { id: "oas", kind: "oas", annualAmount: 8_000, startAge: 65, raiseRate: 0.02 },
  );
  for (const e of p.expenses) {
    e.inflationRate = 0.01;
    e.annualAmount = 45_000;
  }
  return p;
}

function blended(
  mix: { equity: number; bond: number; cash: number },
  r: { equity: number; bond: number; cash: number },
): number {
  return mix.equity * r.equity + mix.bond * r.bond + mix.cash * r.cash;
}

function run(plan_: Plan, scen: Scenario = detScenario(65), assumptions = ZERO_RETURNS) {
  return simulate(plan_, scen, detReturns(plan_.profile.currentAge, plan_.profile.endAge, assumptions));
}

describe("simulate — taxable deficit withdrawals", () => {
  it("funds a retirement spending need from the RRSP without a residual cent shortfall", () => {
    // Regression: the RRSP gross-up used to stop after a fixed iteration count and
    // leave a $0.03 shortfall, which failed an otherwise fully funded plan.
    const p = plan((x) => {
      x.profile.currentAge = 65;
      x.profile.endAge = 66;
      x.accounts = [{ id: "rrsp", type: "rrsp", balance: 2_000_000, assetMix: { equity: 0, bond: 0, cash: 1 } }];
      x.assets = [];
      x.debts = [];
      x.incomes = [{ id: "oas", kind: "oas", annualAmount: 8_500, startAge: 65, raiseRate: 0 }];
      x.expenses = [{ id: "life", annualAmount: 90_000, startAge: 65, inflationRate: 0 }];
      x.savingsPolicy = [];
    });
    const scen = { ...detScenario(65), benefits: { cpp: true, oas: true, gis: false } };
    const out = run(p, scen);
    for (const year of out.years) {
      expect(year.shortfall).toBe(0);
      // Proceeds cover spending to within the whole-cent draw granularity.
      const net = year.income.oas + year.withdrawals.rrsp - year.tax.total - year.expenses;
      expect(net).toBeGreaterThanOrEqual(-0.005);
      expect(net).toBeLessThan(0.02);
    }
    expect(out.summary.success).toBe(true);
    expect(out.years[0]!.balances.rrsp).toBeGreaterThan(1_900_000);
  });

  it("draws the whole balance and records the residual only when the account cannot cover the need", () => {
    const p = plan((x) => {
      x.profile.currentAge = 65;
      x.profile.endAge = 66;
      x.accounts = [{ id: "rrsp", type: "rrsp", balance: 10_000, assetMix: { equity: 0, bond: 0, cash: 1 } }];
      x.assets = [];
      x.debts = [];
      x.incomes = [];
      x.expenses = [{ id: "life", annualAmount: 30_000, startAge: 65, inflationRate: 0 }];
      x.savingsPolicy = [];
    });
    const year = run(p).years[0]!;
    expect(year.withdrawals.rrsp).toBe(10_000);
    expect(year.balances.rrsp).toBe(0);
    expect(year.shortfall).toBeCloseTo(30_000 - 10_000 + year.tax.total, 2);
  });
});

describe("simulate — mortgage funding", () => {
  it("adds fully unfunded installments back to debt and carries them into next year's interest", () => {
    const p = plan((x) => {
      x.profile.endAge = x.profile.currentAge + 1;
      x.accounts = [];
      x.assets = [];
      x.incomes = [];
      x.expenses = [];
      x.savingsPolicy = [];
      x.debts = [
        {
          id: "m",
          kind: "mortgage",
          balance: 10_000,
          rate: 0.12,
          monthlyPayment: 100,
          termYears: 25,
          amortizationYears: 25,
        },
      ];
    });
    const [first, second] = run(p, detScenario(p.profile.currentAge)).years;
    const firstSchedule = mortgageYear({ balance: 10_000, annualRate: 0.12, monthlyPayment: 100 });
    const firstClosing = Math.round((firstSchedule.endBalance + 1_200) * 100) / 100;
    expect(first!.mortgageBreakdown).toMatchObject({
      openingBalance: 10_000,
      scheduledPayment: 1_200,
      unpaidPayment: 1_200,
      closingBalance: firstClosing,
    });
    expect(first!.shortfall).toBe(1_200);
    expect(first!.netWorth).toBe(-firstClosing);

    const nextSchedule = mortgageYear({ balance: firstClosing, annualRate: 0.12, monthlyPayment: 100 });
    expect(second!.mortgageBreakdown?.openingBalance).toBe(firstClosing);
    expect(second!.balances.debt).toBeCloseTo(firstClosing + nextSchedule.interest, 2);
    expect(second!.shortfall).toBe(1_200);
  });

  it.each([
    { savings: 500, unpaid: 700, closing: 9_500, shortfall: 1_000 },
    { savings: 1_300, unpaid: undefined, closing: 8_800, shortfall: 200 },
  ])(
    "funds the mortgage before living expenses with $savings in drawable assets",
    ({ savings, unpaid, closing, shortfall }) => {
      const p = plan((x) => {
        const age = x.profile.currentAge;
        x.profile.endAge = age + 1;
        x.accounts = [{ id: "tfsa", type: "tfsa", balance: savings, assetMix: { equity: 0, bond: 0, cash: 1 } }];
        x.assets = [];
        x.incomes = [];
        x.expenses = [{ id: "life", annualAmount: 300, startAge: age, inflationRate: 0 }];
        x.savingsPolicy = [];
        x.debts = [
          {
            id: "m",
            kind: "mortgage",
            balance: 10_000,
            rate: 0,
            monthlyPayment: 100,
            termYears: 25,
            amortizationYears: 25,
          },
        ];
      });
      const year = run(p).years[0]!;
      expect(year.withdrawals.tfsa).toBe(savings);
      expect(year.cashflow?.scheduledMortgagePayment).toBe(1_200);
      expect(year.mortgageBreakdown?.unpaidPayment).toBe(unpaid);
      expect(year.balances.debt).toBe(closing);
      expect(year.shortfall).toBe(shortfall);
    },
  );
});

describe("simulate — mortgage payment frequencies", () => {
  it("applies biweekly/weekly frequencies so equal annual cash amortizes faster", () => {
    // Same annual cash ($39,000/yr): 12 x $3,250 monthly vs 26 x $1,500 biweekly vs 52 x $750 weekly.
    // Zero returns isolate the amortization difference.
    const debt = {
      id: "m",
      kind: "mortgage" as const,
      rate: 0.06,
      termYears: 25,
      amortizationYears: 25,
      balance: 300_000,
    };
    const base = plan((x) => {
      x.profile.currentAge = 40;
      x.profile.endAge = 41;
      x.accounts = [];
      x.assets = [];
      x.incomes = [{ id: "job", kind: "employment", annualAmount: 120_000, startAge: 40, raiseRate: 0 }];
      x.expenses = [{ id: "life", name: "Life", annualAmount: 60_000, startAge: 40, inflationRate: 0 }];
      x.savingsPolicy = [];
    });
    const monthly = run({ ...base, debts: [{ ...debt, monthlyPayment: 3_250 }] }).years[0]!.balances.debt;
    const biweekly = run({ ...base, debts: [{ ...debt, monthlyPayment: 1_500, paymentFrequency: "biweekly" }] })
      .years[0]!.balances.debt;
    const weekly = run({ ...base, debts: [{ ...debt, monthlyPayment: 750, paymentFrequency: "weekly" }] }).years[0]!
      .balances.debt;
    expect(biweekly).toBeLessThan(monthly);
    expect(weekly).toBeLessThan(biweekly);
  });
});

describe("simulate — focused, hand-checked cases", () => {
  it("a simple employed plan: income, tax, expenses, default surplus to non-registered", () => {
    const p = plan((x) => {
      x.profile.currentAge = 40;
      x.profile.endAge = 42;
      x.accounts = [{ id: "nr", type: "nonreg", balance: 0, assetMix: { equity: 0, bond: 0, cash: 1 } }];
      x.assets = [];
      x.debts = [];
      x.incomes = [{ id: "job", kind: "employment", annualAmount: 120_000, startAge: 40, raiseRate: 0 }];
      x.expenses = [
        { id: "living", name: "Living costs", annualAmount: 30_000, startAge: 40, inflationRate: 0.01 },
        { id: "travel", name: "Travel", annualAmount: 50_000, startAge: 40, endAge: 40, inflationRate: 0 },
        { id: "inactive", name: "Later expense", annualAmount: 700, startAge: 41, inflationRate: 0 },
      ];
      x.savingsPolicy = [];
    });
    const out = run(p, detScenario(65), ZERO_RETURNS);
    expect(out.years).toHaveLength(3); // ages 40, 41, 42
    const y = out.years[0]!;
    expect(y.age).toBe(40);
    expect(y.income.employment).toBe(120_000);
    expect(y.expenses).toBe(80_000);
    expect(y.expenseBreakdown).toEqual([
      { id: "living", name: "Living costs", amount: 30_000, sourceIndex: 0 },
      { id: "travel", name: "Travel", amount: 50_000, sourceIndex: 1 },
    ]);
    expect(y.expenseBreakdown!.reduce((sum, item) => sum + item.amount, 0)).toBeCloseTo(y.expenses, 2);
    const t = combinedTax({
      employmentIncome: 120_000,
      otherTaxableIncome: 0,
      rrspWithdrawals: 0,
      pensionEligibleIncome: 0,
      capitalGains: 0,
      dividendsEligible: 0,
      age: 40,
    });
    expect(y.tax.total).toBeCloseTo(t.total, 2);
    // Surplus flows to non-registered by default (empty policy), after tax + expenses.
    expect(y.contributions.nonreg).toBeCloseTo(120_000 - t.total - 80_000, 2);
    expect(y.balances.nonreg).toBeCloseTo(120_000 - t.total - 80_000, 2);
    expect(y.balances.cash).toBe(0); // default sweep lands once in non-reg, not cash too
    expect(y.netWorth).toBeCloseTo(120_000 - t.total - 80_000, 2);
    // TFSA room: seeded with the 2026 cumulative (includes the 2026 limit) + one more limit.
    expect(y.tfsaRoom).toBe(tables.tfsa.cumulativeRoomAsOf2026 + tables.tfsa.annualLimit);
    // RRSP room: 18% of earned income, first year carryforward 0.
    expect(y.rrspRoom).toBeCloseTo(tables.rrsp.incomeRate * 120_000, 8);
    expect(y.withdrawals).toEqual({ tfsa: 0, rrsp: 0, nonreg: 0 });
    expect(y.shortfall).toBe(0);
    expect(y.warnings).toEqual([
      "CPP and CPP2 payroll deductions are off for this projection.",
      "EI payroll deductions are off for this projection.",
    ]);
  });

  it("retirement, CPP/OAS start events, and GIS for a 65-year-old retiree", () => {
    const p = plan((x) => {
      x.profile.currentAge = 65;
      x.profile.endAge = 66;
      x.accounts = [
        { id: "rrsp", type: "rrsp", balance: 200_000, assetMix: { equity: 0, bond: 0, cash: 1 } },
        { id: "nr", type: "nonreg", balance: 0, assetMix: { equity: 0, bond: 0, cash: 1 } },
      ];
      x.assets = [];
      x.debts = [];
      x.incomes = [
        { id: "cpp", kind: "cpp", annualAmount: 8_000, startAge: 65, raiseRate: 0 },
        { id: "oas", kind: "oas", annualAmount: 8_000, startAge: 65, raiseRate: 0 },
        { id: "dividend", kind: "other", annualAmount: 2_000, startAge: 65, raiseRate: 0 },
      ];
      x.expenses = [{ id: "life", name: "Life", annualAmount: 12_000, startAge: 65, inflationRate: 0 }];
      x.savingsPolicy = [];
    });
    const out = run(p);
    const y = out.years[0]!;
    expect(y.age).toBe(65);
    expect(y.events).toContain("retirement");
    expect(y.events).toContain("cpp-start");
    expect(y.events).toContain("oas-start");
    expect(y.income.cpp).toBe(8_000);
    expect(y.income.oas).toBe(8_000);
    // GIS income = cpp 8,000 + other 2,000 (employment 0, no prior withdrawals).
    expect(y.income.gis).toBeCloseTo(
      gisAnnual(
        65,
        { cpp: 8_000, rrspRrifWithdrawals: 0, employmentIncome: 0, otherTaxableIncome: 2_000, tfsaWithdrawals: 0 },
        tables,
      ),
      2,
    );
    // CPP and OAS are taxable in reality; the combined engine treats them as other taxable income.
    const taxTables = applyIndexation(tables, 1981 + 65 - tables.year);
    const t = combinedTax(
      {
        employmentIncome: 0,
        otherTaxableIncome: 18_000,
        rrspWithdrawals: 0,
        pensionEligibleIncome: 0,
        capitalGains: 0,
        dividendsEligible: 0,
        age: 65,
      },
      taxTables,
    );
    expect(y.tax.total).toBeCloseTo(t.total, 2);
    expect(y.tax.oasClawback).toBe(0); // far below the recovery threshold
    // Surplus = cpp + oas + other income + GIS - tax - expenses -> default non-registered
    expect(y.contributions.nonreg).toBeCloseTo(18_000 + y.income.gis - t.total - 12_000, 2);
    expect(y.balances.rrsp).toBeCloseTo(200_000, 2); // untouched
  });

  it("an employer-matched policy adds match money to the RRSP and the income-side inflow", () => {
    const p = plan((x) => {
      x.profile.currentAge = 40;
      x.profile.endAge = 42;
      x.accounts = [
        { id: "rrsp", type: "rrsp", balance: 0, assetMix: { equity: 0, bond: 0, cash: 1 } },
        { id: "nr", type: "nonreg", balance: 0, assetMix: { equity: 0, bond: 0, cash: 1 } },
      ];
      x.assets = [];
      x.debts = [];
      x.incomes = [{ id: "job", kind: "employment", annualAmount: 120_000, startAge: 40, raiseRate: 0 }];
      x.expenses = [{ id: "life", name: "Life", annualAmount: 80_000, startAge: 40, inflationRate: 0 }];
      x.savingsPolicy = [{ id: "match", priority: 1, target: "rrsp-match", matchRate: 0.05 }];
      x.rrspDeductionLimit = tables.rrsp.annualLimit;
    });
    const out = run(p);
    const y = out.years[0]!;
    const personal = y.contributions.rrsp - y.cashflow!.employerRrspMatch;
    const revisedTax = combinedTax({
      employmentIncome: 120_000 + y.cashflow!.employerRrspMatch,
      employmentRrspDeduction: y.contributions.rrsp,
      otherTaxableIncome: 0,
      rrspWithdrawals: 0,
      pensionEligibleIncome: 0,
      capitalGains: 0,
      dividendsEligible: 0,
      age: 40,
    }).total;
    expect(personal).toBeCloseTo(120_000 - 80_000 - revisedTax, 1);
    expect(y.income.other).toBeCloseTo(y.cashflow!.employerRrspMatch, 2);
    const expectedRoom =
      tables.rrsp.annualLimit -
      y.contributions.rrsp +
      Math.min(tables.rrsp.incomeRate * (120_000 + y.cashflow!.employerRrspMatch), tables.rrsp.annualLimit);
    expect(y.rrspRoom).toBeCloseTo(expectedRoom, 2);
  });

  it("caps mortgage prepayment after scheduled payments and retains excess as cash", () => {
    const p = plan((x) => {
      x.profile.currentAge = 40;
      x.profile.endAge = 41;
      x.accounts = [{ id: "nr", type: "nonreg", balance: 0, assetMix: { equity: 0, bond: 0, cash: 1 } }];
      x.assets = [];
      x.debts = [
        {
          id: "m",
          kind: "mortgage",
          rate: 0,
          termYears: 1,
          amortizationYears: 1,
          balance: 2_500,
          monthlyPayment: 0.01,
        },
      ];
      x.incomes = [{ id: "job", kind: "employment", annualAmount: 120_000, startAge: 40, raiseRate: 0 }];
      x.expenses = [{ id: "life", name: "Life", annualAmount: 10_000, startAge: 40, inflationRate: 0 }];
      x.savingsPolicy = [{ id: "prepay", priority: 1, target: "mortgage-prepay" }];
    });
    const y = run(p).years[0]!;
    expect(y.savings.mortgage).toBeCloseTo(2_499.88, 2);
    expect(y.balances.debt).toBe(0);
    expect(y.balances.cash).toBeGreaterThan(70_000);
    expect(y.balances.nonreg).toBe(0);
    expect(y.netWorth).toBeCloseTo(-2_500 + 120_000 - 10_000 - y.tax.total, 2);
  });

  it("keeps a savings step active through untilAge, then stops it", () => {
    const p = plan((x) => {
      x.profile.currentAge = 40;
      x.profile.endAge = 42;
      x.accounts = [
        { id: "tfsa", type: "tfsa", balance: 0, assetMix: { equity: 0, bond: 0, cash: 1 } },
        { id: "nr", type: "nonreg", balance: 0, assetMix: { equity: 0, bond: 0, cash: 1 } },
      ];
      x.assets = [];
      x.debts = [];
      x.incomes = [{ id: "job", kind: "employment", annualAmount: 120_000, startAge: 40, raiseRate: 0 }];
      x.expenses = [{ id: "life", name: "Life", annualAmount: 80_000, startAge: 40, inflationRate: 0 }];
      x.savingsPolicy = [{ id: "tfsa-through-40", priority: 1, target: "tfsa", untilAge: 40 }];
    });
    const years = run(p).years;
    expect(years[0]!.contributions.tfsa).toBeGreaterThan(0);
    expect(years[1]!.contributions.tfsa).toBe(0);
    expect(years[1]!.contributions.nonreg).toBeGreaterThan(0);
  });

  it("indexes federal and Ontario thresholds for each projected calendar year", () => {
    const p = plan((x) => {
      x.profile.currentAge = 45;
      x.profile.endAge = 65;
      x.accounts = [];
      x.assets = [];
      x.debts = [];
      x.incomes = [{ id: "job", kind: "employment", annualAmount: 140_000, startAge: 45, raiseRate: 0 }];
      x.expenses = [{ id: "life", name: "Life", annualAmount: 0, startAge: 45, inflationRate: 0 }];
      x.savingsPolicy = [];
    });
    const years = run(p).years;
    const first = years[0]!;
    const last = years[years.length - 1]!;
    const shape: IncomeForTax = {
      employmentIncome: 140_000,
      otherTaxableIncome: 0,
      rrspWithdrawals: 0,
      pensionEligibleIncome: 0,
      capitalGains: 0,
      dividendsEligible: 0,
      age: 65,
    };
    const current = combinedTax({ ...shape, age: 45 }, tables);
    const indexedTables = applyIndexation(tables, 20);
    const indexed = combinedTax(shape, indexedTables);
    expect(first.tax.federal).toBeCloseTo(current.federal, 2);
    expect(first.tax.provincial).toBeCloseTo(current.provincial, 2);
    expect(last.tax.federal).toBeCloseTo(indexed.federal, 2);
    expect(last.tax.provincial).toBeCloseTo(indexed.provincial, 2);
    expect(last.tax.federal).toBeLessThan(first.tax.federal);
    expect(last.tax.provincial).toBeLessThan(first.tax.provincial);
  });

  it("does not count OAS as GIS income", () => {
    const p = plan((x) => {
      x.profile.currentAge = 65;
      x.profile.endAge = 66;
      x.accounts = [];
      x.assets = [];
      x.debts = [];
      x.incomes = [{ id: "oas", kind: "oas", annualAmount: 10_000, startAge: 65, raiseRate: 0 }];
      x.expenses = [{ id: "life", name: "Life", annualAmount: 0, startAge: 65, inflationRate: 0 }];
      x.savingsPolicy = [];
    });
    const y = run(p).years[0]!;
    expect(y.income.oas).toBe(10_000);
    expect(y.income.gis).toBeCloseTo(tables.gis.annualMaxSingle, 2);
  });

  it("does not let prior non-reg capital losses reduce GIS-tested ordinary income", () => {
    const p = plan((x) => {
      x.profile.currentAge = 64;
      x.profile.endAge = 65;
      x.accounts = [
        { id: "nr", type: "nonreg", balance: 1_000, bookValue: 2_000, assetMix: { equity: 0, bond: 0, cash: 1 } },
      ];
      x.assets = [];
      x.debts = [];
      x.incomes = [{ id: "other", kind: "other", annualAmount: 5_000, startAge: 64, raiseRate: 0 }];
      x.incomes.push({ id: "oas", kind: "oas", annualAmount: 8_000, startAge: 65, raiseRate: 0 });
      x.expenses = [{ id: "life", name: "Life", annualAmount: 6_000, startAge: 64, inflationRate: 0 }];
      x.savingsPolicy = [];
    });
    const years = run(p).years;
    expect(years[0]!.withdrawals.nonreg).toBe(1_000);
    expect(years[1]!.income.gis).toBeCloseTo(
      gisAnnual(
        65,
        { cpp: 0, rrspRrifWithdrawals: 0, employmentIncome: 0, otherTaxableIncome: 5_000, tfsaWithdrawals: 0 },
        tables,
      ),
      2,
    );
  });

  it("keeps surplus in cash when every savings-policy account target is absent", () => {
    const p = plan((x) => {
      x.profile.currentAge = 40;
      x.profile.endAge = 41;
      x.accounts = [];
      x.assets = [];
      x.debts = [];
      x.incomes = [{ id: "job", kind: "employment", annualAmount: 120_000, startAge: 40, raiseRate: 0 }];
      x.expenses = [{ id: "life", name: "Life", annualAmount: 10_000, startAge: 40, inflationRate: 0 }];
      x.savingsPolicy = [
        { id: "tfsa", priority: 1, target: "tfsa" },
        { id: "rrsp", priority: 2, target: "rrsp" },
        { id: "match", priority: 3, target: "rrsp-match", matchRate: 0.05 },
        { id: "nonreg", priority: 4, target: "nonreg" },
      ];
    });
    const y = run(p).years[0]!;
    expect(y.contributions).toEqual({ tfsa: 0, rrsp: 0, nonreg: 0 });
    expect(y.income.other).toBe(0);
    expect(y.balances.cash).toBeCloseTo(120_000 - y.tax.total - 10_000, 2);
    expect(y.netWorth).toBeCloseTo(y.balances.cash, 2);
  });

  it("caps OAS recovery at the benefit actually paid and charges none before OAS starts", () => {
    const p = plan((x) => {
      x.profile.currentAge = 65;
      x.profile.endAge = 66;
      x.accounts = [];
      x.assets = [];
      x.debts = [];
      x.incomes = [
        { id: "job", kind: "employment", annualAmount: 300_000, startAge: 65, raiseRate: 0 },
        { id: "oas", kind: "oas", annualAmount: 1_000, startAge: 66, raiseRate: 0 },
      ];
      x.expenses = [{ id: "life", name: "Life", annualAmount: 0, startAge: 65, inflationRate: 0 }];
      x.savingsPolicy = [];
    });
    const years = run(p).years;
    expect(years[0]!.income.oas).toBe(0);
    expect(years[0]!.tax.oasClawback).toBe(0);
    expect(years[1]!.income.oas).toBe(1_000);
    expect(years[1]!.tax.oasClawback).toBe(1_000);
  });

  it("grosses up non-reg proceeds to cover the tax on realized gains", () => {
    const p = plan((x) => {
      x.profile.currentAge = 50;
      x.profile.endAge = 51;
      x.accounts = [
        { id: "nr", type: "nonreg", balance: 100_000, bookValue: 0, assetMix: { equity: 0, bond: 0, cash: 1 } },
      ];
      x.assets = [];
      x.debts = [];
      x.incomes = [{ id: "job", kind: "employment", annualAmount: 100_000, startAge: 50, raiseRate: 0 }];
      const taxTables = applyIndexation(tables, 1981 + 50 - tables.year);
      const baseTax = combinedTax(
        {
          employmentIncome: 100_000,
          otherTaxableIncome: 0,
          rrspWithdrawals: 0,
          pensionEligibleIncome: 0,
          capitalGains: 0,
          dividendsEligible: 0,
          age: 50,
        },
        taxTables,
      ).total;
      x.expenses = [
        { id: "life", name: "Life", annualAmount: 100_000 - baseTax + 1_000, startAge: 50, inflationRate: 0 },
      ];
      x.savingsPolicy = [];
    });
    const y = run(p).years[0]!;
    expect(y.withdrawals.nonreg).toBeGreaterThan(1_000);
    expect(y.shortfall).toBe(0);
    expect(y.tax.total).toBeGreaterThan(
      combinedTax(
        {
          employmentIncome: 100_000,
          otherTaxableIncome: 0,
          rrspWithdrawals: 0,
          pensionEligibleIncome: 0,
          capitalGains: 0,
          dividendsEligible: 0,
          age: 50,
        },
        applyIndexation(tables, 1981 + 50 - tables.year),
      ).total,
    );
  });

  it("clips a return below -100% at zero instead of producing negative holdings", () => {
    const p = plan((x) => {
      x.profile.currentAge = 40;
      x.profile.endAge = 41;
      x.accounts = (["tfsa", "rrsp", "nonreg"] as const).map((type) => ({
        id: type,
        type,
        balance: 100,
        assetMix: { equity: 1, bond: 0, cash: 0 },
      }));
      x.assets = [];
      x.debts = [];
      x.incomes = [];
      x.expenses = [{ id: "life", name: "Life", annualAmount: 0, startAge: 40, inflationRate: 0 }];
      x.savingsPolicy = [];
    });
    const y = simulate(p, detScenario(65), { years: [{ age: 40, equity: -1.5, bond: 0, cash: 0 }] }).years[0]!;
    expect(y.balances.tfsa).toBe(0);
    expect(y.balances.rrsp).toBe(0);
    expect(y.balances.nonreg).toBe(0);
    expect(y.netWorth).toBe(0);
  });

  it("the negative-amortization warning is emitted by the stepper (Task 10 note)", () => {
    const p = plan((x) => {
      x.debts[0]!.monthlyPayment = 100;
    });
    const out = run(p);
    const y = out.years[0]!;
    expect(y.warnings.some((w) => /negative amortization/i.test(w))).toBe(true);
    expect(y.balances.debt).toBeGreaterThan(350_000); // payment cannot cover interest
    expect(y.savings.mortgage).toBe(0);
  });

  it("exempts a primary-home sale from capital gains tax", () => {
    const sellAge = 50;
    const p = plan((x) => {
      x.profile.endAge = 52;
      x.accounts = [{ id: "nr", type: "nonreg", balance: 0, assetMix: { equity: 0, bond: 0, cash: 1 } }];
      x.incomes = [];
      x.expenses = [{ id: "life", name: "Life", annualAmount: 0, startAge: 45, inflationRate: 0 }];
      x.assets[0]!.sellEvent = { age: sellAge, costsPct: 0.05 };
      x.debts = [];
    });
    const out = run(p);
    const sold = out.years.find((y) => y.age === sellAge)!;
    const value = 700_000 * Math.pow(1.02, sellAge - 45);
    const proceeds = value * 0.95;
    expect(sold.events).toContain("home-sold");
    expect(sold.balances.home).toBe(0);
    // CRA Folio S1-F3-C2: the model assumes the primary residence is designated for all years owned.
    expect(sold.taxableIncome).toBe(0);
    expect(sold.withdrawals.nonreg).toBe(0);
    expect(sold.balances.nonreg).toBeCloseTo(proceeds, 2);
    // Later years: home stays 0, nonreg persists.
    expect(out.years[out.years.length - 1]!.balances.home).toBe(0);
  });

  it("projects, appreciates, and sells other assets with net proceeds and taxable gains", () => {
    const sellAge = 50;
    const p = plan((x) => {
      x.profile.endAge = 52;
      x.accounts = [{ id: "nr", type: "nonreg", balance: 0, assetMix: { equity: 0, bond: 0, cash: 1 } }];
      x.incomes = [];
      x.expenses = [{ id: "life", name: "Life", annualAmount: 0, startAge: 45, inflationRate: 0 }];
      x.assets = [
        {
          id: "rental",
          kind: "other",
          name: "Rental",
          value: 100_000,
          appreciationRate: 0.1,
          sellEvent: { age: sellAge, costsPct: 0.1 },
        },
      ];
      x.debts = [];
    });
    const out = run(p, detScenario(65));
    const beforeSale = out.years.find((y) => y.age === sellAge - 1)!;
    const sold = out.years.find((y) => y.age === sellAge)!;
    const value = 100_000 * Math.pow(1.1, sellAge - p.profile.currentAge);
    const proceeds = value * 0.9;
    const gain = Math.max(0, proceeds - 100_000);
    const t = combinedTax(
      {
        employmentIncome: 0,
        otherTaxableIncome: 0,
        rrspWithdrawals: 0,
        pensionEligibleIncome: 0,
        capitalGains: gain,
        dividendsEligible: 0,
        age: sellAge,
      },
      applyIndexation(tables, 1981 + sellAge - tables.year),
    );

    expect(beforeSale.balances.otherAssets).toBeCloseTo(value, 2);
    expect(beforeSale.balances.home).toBe(0);
    expect(sold.events).toContain("other-asset-sold");
    expect(sold.balances.otherAssets).toBe(0);
    expect(sold.taxableIncome).toBeCloseTo(0.5 * gain, 2);
    expect(sold.tax.total).toBeCloseTo(t.total, 2);
    expect(sold.withdrawals.nonreg).toBeCloseTo(t.total, 1); // whole-cent draw
    expect(sold.balances.nonreg).toBeCloseTo(proceeds - t.total, 1);
    expect(sold.netWorth).toBeCloseTo(proceeds - t.total, 2);
  });

  it("starts the default RRIF minimum the year after age-71 conversion", () => {
    const p = plan((x) => {
      x.profile.currentAge = 71;
      x.profile.endAge = 73;
      x.accounts = [{ id: "rrsp", type: "rrsp", balance: 400_000, assetMix: { equity: 0, bond: 0, cash: 1 } }];
      x.assets = [];
      x.debts = [];
      x.incomes = [];
      x.expenses = [];
      x.savingsPolicy = [];
    });
    const out = run(p, detScenario(70));
    const y71 = out.years[0]!;
    const y72 = out.years[1]!;
    expect(y71.rrifMinimumWithdrawal).toBe(0);
    // CRA factor for age 71 at January 1: 5.28% x 400,000 = 21,120.
    expect(y72.withdrawals.rrsp).toBeCloseTo(21_120, 2);
    expect(y72.rrifMinimumWithdrawal).toBeCloseTo(21_120, 2);
    expect(y72.balances.rrsp).toBeCloseTo(400_000 - 21_120, 2);
    // Income: employment 0; taxable income includes the RRIF draw.
    expect(y72.taxableIncome).toBeCloseTo(21_120, 2);
    expect(y72.income.cpp + y72.income.oas + y72.income.other).toBe(0);
  });

  it("records only the mandatory minimum separately when voluntary RRSP withdrawals add to it", () => {
    const p = plan((x) => {
      x.profile.currentAge = 72;
      x.profile.endAge = 73;
      x.accounts = [{ id: "rrsp", type: "rrsp", balance: 400_000, assetMix: { equity: 0, bond: 0, cash: 1 } }];
      x.assets = [];
      x.debts = [];
      x.incomes = [];
      x.expenses = [{ id: "life", name: "Life", annualAmount: 100_000, startAge: 71, inflationRate: 0 }];
      x.savingsPolicy = [];
    });
    const y71 = run(p, detScenario(70)).years[0]!;

    expect(y71.rrifMinimumWithdrawal).toBeCloseTo(21_120, 2);
    expect(y71.withdrawals.rrsp).toBeGreaterThan(y71.rrifMinimumWithdrawal!);
    expect(y71.contributions.tfsa + y71.contributions.nonreg).toBe(0);
  });

  it("records zero RRIF minimums on fresh rows before age 71 and when no RRSP balance exists", () => {
    const pre71 = plan((x) => {
      x.profile.currentAge = 69;
      x.profile.endAge = 70;
      x.accounts = [{ id: "rrsp", type: "rrsp", balance: 400_000, assetMix: { equity: 0, bond: 0, cash: 1 } }];
      x.assets = [];
      x.debts = [];
      x.incomes = [];
      x.expenses = [{ id: "life", name: "Life", annualAmount: 12_000, startAge: 70, inflationRate: 0 }];
      x.savingsPolicy = [];
    });
    const noRrsp = plan((x) => {
      x.profile.currentAge = 70;
      x.profile.endAge = 72;
      x.accounts = [];
      x.assets = [];
      x.debts = [];
      x.incomes = [];
      x.expenses = [];
      x.savingsPolicy = [];
    });

    expect(run(pre71, detScenario(69)).years.map((year) => year.rrifMinimumWithdrawal)).toEqual([0, 0]);
    expect(run(noRrsp, detScenario(70)).years.map((year) => year.rrifMinimumWithdrawal)).toEqual([0, 0, 0]);
  });
});

describe("simulate — v5 rule changes", () => {
  it("deducts policy RRSP deposits within the opening limit", () => {
    const p = plan((x) => {
      x.profile.currentAge = 45;
      x.profile.endAge = 46;
      x.accounts = [{ id: "rrsp", type: "rrsp", balance: 0, assetMix: { equity: 0, bond: 0, cash: 1 } }];
      x.assets = [];
      x.debts = [];
      x.incomes = [{ id: "job", kind: "employment", annualAmount: 100_000, startAge: 45, raiseRate: 0 }];
      x.expenses = [];
      x.savingsPolicy = [{ id: "deposit", priority: 1, target: "rrsp", perYearCap: 5_000 }];
      x.rrspDeductionLimit = 5_000;
    });
    const year = run(p).years[0]!;

    // CRA line 20800: a policy deposit is deducted in the year it lands.
    expect(year.contributions.rrsp).toBe(5_000);
    expect(year.taxableIncome).toBe(95_000);
    expect(year.rrspRoom).toBeCloseTo(18_000, 2);
  });

  it("exempts a primary-home sale and repays its mortgage before scheduled payments", () => {
    const p = plan((x) => {
      x.profile.currentAge = 65;
      x.profile.endAge = 66;
      x.accounts = [{ id: "nr", type: "nonreg", balance: 0, assetMix: { equity: 0, bond: 0, cash: 1 } }];
      x.assets = [
        {
          id: "home",
          kind: "primary-home",
          value: 1_000_000,
          appreciationRate: 0,
          sellEvent: { age: 65, costsPct: 0.05 },
        },
      ];
      x.debts = [
        {
          id: "mortgage",
          kind: "mortgage",
          rate: 0.05,
          termYears: 20,
          amortizationYears: 25,
          balance: 500_000,
          monthlyPayment: 2_000,
        },
      ];
      x.incomes = [];
      x.expenses = [];
      x.savingsPolicy = [];
    });
    const year = run(p).years[0]!;

    // CRA Folio S1-F3-C2 principal-residence exemption; plan rules apply net proceeds to debt first.
    expect(year.taxableIncome).toBe(0);
    expect(year.cashflow?.mortgagePayoffFromSale).toBe(500_000);
    expect(year.cashflow?.scheduledMortgagePayment).toBe(0);
    expect(year.balances.debt).toBe(0);
    expect(year.cashflow?.assetSaleToNonreg).toBe(450_000);
    expect(year.assetBreakdown?.[0]?.sale?.proceeds).toBe(950_000);
  });

  it("applies the conversion-year rule and the age-at-January-1 factor to an early RRIF", () => {
    const p = plan((x) => {
      x.profile.currentAge = 55;
      x.profile.endAge = 57;
      x.accounts = [
        {
          id: "rrsp",
          type: "rrsp",
          rrifConversionAge: 55,
          balance: 350_000,
          assetMix: { equity: 0, bond: 0, cash: 1 },
        },
      ];
      x.assets = [];
      x.debts = [];
      x.incomes = [];
      x.expenses = [];
      x.savingsPolicy = [];
    });
    const years = run(p).years;

    // CRA RRIF minimum starts the year after conversion; age 56 uses Jan-1 age 55, factor 1/35.
    expect(years[0]!.rrifMinimumWithdrawal).toBe(0);
    expect(years[1]!.rrifMinimumWithdrawal).toBeCloseTo(350_000 / 35, 2);
    expect(years[2]!.rrifMinimumWithdrawal).toBeGreaterThan(0);
  });

  it("takes the RRIF minimum only from the converted account and deposits only to the unconverted one", () => {
    const p = plan((x) => {
      x.profile.currentAge = 62;
      x.profile.endAge = 63;
      x.accounts = [
        {
          id: "rrif",
          type: "rrsp",
          rrifConversionAge: 60,
          balance: 290_000,
          assetMix: { equity: 0, bond: 0, cash: 1 },
        },
        { id: "rrsp", type: "rrsp", balance: 100_000, assetMix: { equity: 0, bond: 0, cash: 1 } },
        { id: "tfsa", type: "tfsa", balance: 0, assetMix: { equity: 0, bond: 0, cash: 1 } },
      ];
      x.assets = [];
      x.debts = [];
      x.incomes = [{ id: "pay", kind: "employment", annualAmount: 120_000, startAge: 62, raiseRate: 0 }];
      x.expenses = [];
      x.savingsPolicy = [{ id: "rrsp", target: "rrsp", priority: 1, perYearCap: 5_000 }];
      x.rrspDeductionLimit = 20_000;
    });
    const year = run(p).years[0]!;

    // IC78-18R7: age 61 at January 1 uses 1/(90 - 61) on the fund's opening balance; the other RRSP is not a RRIF.
    expect(year.rrifMinimumWithdrawal).toBe(10_000);
    expect(year.accountBreakdown?.find((a) => a.id === "rrif")).toMatchObject({
      withdrawals: 10_000,
      contributions: 0,
    });
    expect(year.accountBreakdown?.find((a) => a.id === "rrsp")).toMatchObject({ withdrawals: 0, contributions: 5_000 });
  });

  it("carries and reports unused RRSP room after age 71 while blocking deposits", () => {
    const p = plan((x) => {
      x.profile.currentAge = 71;
      x.profile.endAge = 73;
      x.accounts = [
        { id: "rrsp", type: "rrsp", balance: 100_000, assetMix: { equity: 0, bond: 0, cash: 1 } },
        { id: "nonreg", type: "nonreg", balance: 0, assetMix: { equity: 0, bond: 0, cash: 1 } },
      ];
      x.assets = [];
      x.debts = [];
      x.incomes = [{ id: "other", kind: "other", annualAmount: 80_000, startAge: 71, raiseRate: 0 }];
      x.expenses = [];
      x.savingsPolicy = [{ id: "rrsp", target: "rrsp", priority: 1, perYearCap: 4_000 }];
      x.rrspDeductionLimit = 10_000;
    });
    const years = run(p).years;

    // CRA keeps unused deduction room after 71; a RRIF cannot take contributions, so the room stays unused.
    // Age 71: the account is not yet a RRIF, so the capped step deposits 4,000 of the 10,000 room.
    expect(years[0]!.contributions.rrsp).toBe(4_000);
    expect(years[0]!.rrspRoom).toBe(6_000);
    expect(years[1]!.contributions.rrsp).toBe(0);
    expect(years[1]!.rrspRoom).toBe(6_000);
    expect(years[2]!.rrspRoom).toBe(6_000);
  });

  it("applies the OAS 75+ increase to each active stream", () => {
    const p = plan((x) => {
      x.profile.currentAge = 75;
      x.profile.endAge = 76;
      x.accounts = [];
      x.assets = [];
      x.debts = [];
      x.incomes = [{ id: "oas", kind: "oas", annualAmount: 1_000, startAge: 75, raiseRate: 0 }];
      x.expenses = [];
      x.savingsPolicy = [];
    });
    const year = run(p, { ...detScenario(65), benefits: { cpp: true, oas: true, gis: false } }).years[0]!;

    // Service Canada: OAS is permanently 10% higher from age 75.
    expect(year.income.oas).toBe(1_100);
    expect(year.incomeBreakdown?.[0]?.amount).toBe(1_100);
  });

  it("applies pension income credits only to RRIF withdrawals after conversion at 65+", () => {
    const p = plan((x) => {
      x.profile.currentAge = 65;
      x.profile.endAge = 66;
      x.accounts = [
        {
          id: "rrsp",
          type: "rrsp",
          rrifConversionAge: 55,
          balance: 100_000,
          assetMix: { equity: 0, bond: 0, cash: 1 },
        },
      ];
      x.assets = [];
      x.debts = [];
      x.incomes = [];
      x.expenses = [{ id: "life", annualAmount: 12_000, startAge: 65, inflationRate: 0 }];
      x.savingsPolicy = [];
    });
    const year = run(p).years[0]!;
    const expected = combinedTax(
      {
        employmentIncome: 0,
        otherTaxableIncome: 0,
        rrspWithdrawals: year.withdrawals.rrsp,
        pensionEligibleIncome: year.withdrawals.rrsp,
        capitalGains: 0,
        dividendsEligible: 0,
        age: 65,
      },
      applyIndexation(tables, 1981 + 65 - tables.year),
    );

    // CRA line 31400: converted RRIF income is eligible from age 65; RRSP lump sums are not.
    expect(year.withdrawals.rrsp).toBeGreaterThan(0);
    expect(year.tax.total).toBeCloseTo(expected.total, 2);
  });
});

describe("simulate — summary semantics", () => {
  it("a healthy plan succeeds with no failureAge", () => {
    const out = run(healthyPlan(), detScenario(65), MIXED_RETURNS);
    expect(out.summary.success).toBe(true);
    expect(out.summary.failureAge).toBeUndefined();
    expect(out.summary.finalNetWorth).toBeGreaterThan(0);
  });

  it("validates the plan first — invalid input throws derive validatePlan errors", () => {
    const bad = plan((x) => {
      x.profile.endAge = 40; // <= currentAge 45
    });
    expect(() => run(bad)).toThrow(/validatePlan/);
    const bad2 = plan((x) => {
      x.profile.currentAge = 0;
    });
    expect(() => run(bad2)).toThrow(/validatePlan/);
  });
});

describe("simulate — run-out (Review Focus #3)", () => {
  it("spendthrift plan with a small RRSP: runs to endAge, post-exhaustion shortfall every year, no NaN", () => {
    const p = plan((x) => {
      x.profile.currentAge = 60;
      x.profile.endAge = 95;
      x.accounts = [{ id: "rrsp", type: "rrsp", balance: 50_000, assetMix: { equity: 0, bond: 0, cash: 1 } }];
      x.assets = [];
      x.debts = [];
      x.incomes = [];
      x.expenses = [{ id: "life", name: "Life", annualAmount: 30_000, startAge: 60, inflationRate: 0 }];
      x.savingsPolicy = [];
    });
    const out = run(p, detScenario(60));
    expect(out.years).toHaveLength(36); // ages 60..95 inclusive
    expect(out.summary.success).toBe(false);
    expect(out.summary.failureAge).toBe(61); // RRSP drained by the taxed draw in year 60
    for (const y of out.years) {
      // No NaN anywhere: every numeric field must be finite.
      const numbers = [
        y.income.employment,
        y.income.cpp,
        y.income.oas,
        y.income.gis,
        y.income.other,
        y.taxableIncome,
        y.tax.total,
        y.expenses,
        y.shortfall,
        y.netWorth,
        y.balances.tfsa,
        y.balances.rrsp,
        y.balances.nonreg,
        y.balances.debt,
      ];
      for (const n of numbers) expect(Number.isFinite(n)).toBe(true);
      expect(y.balances.rrsp).toBeGreaterThanOrEqual(0);
    }
    // With no OAS stream, the full expense remains unfunded after RRSP exhaustion.
    for (const y of out.years.filter((yy) => yy.age >= 62)) {
      expect(y.shortfall).toBe(30_000);
      expect(y.income.gis).toBe(0);
      expect(y.balances.rrsp).toBe(0);
      expect(y.withdrawals.rrsp).toBe(0);
    }
    // Failure age is the first shortfall year.
    expect(out.years.filter((y) => y.shortfall > 0)[0]!.age).toBe(61);
  });
});

describe("simulate — per-year reconciliation property (money cannot leak)", () => {
  it("netWorth change == inflows (income + account growth) - outflows (expenses, tax, mortgage interest), every year", () => {
    const p = healthyPlan();
    const strat = detScenario(65, MIXED_RETURNS);
    const returns = detReturns(45, 95, MIXED_RETURNS);
    const out = simulate(p, strat, returns);

    const rrspMix = p.accounts[0]!.assetMix!;
    const tfSaMix = p.accounts[1]!.assetMix!;
    const nrMix = p.accounts[2]!.assetMix!;
    const debt = p.debts[0]!;
    const home = p.assets[0]!;

    let prevBalances = initialBalances(p);
    let prevNW =
      prevBalances.tfsa +
      prevBalances.rrsp +
      prevBalances.nonreg +
      prevBalances.home +
      (prevBalances.otherAssets ?? 0) -
      prevBalances.debt;

    for (let i = 0; i < out.years.length; i++) {
      const y = out.years[i]!;
      const r = returns.years[i]!;
      const b = (mix: NonNullable<AccountPlan["assetMix"]>) => blended(mix, r);

      const growthTfSa = (prevBalances.tfsa - y.withdrawals.tfsa + y.contributions.tfsa) * b(tfSaMix);
      const growthRrsp = (prevBalances.rrsp - y.withdrawals.rrsp + y.contributions.rrsp) * b(rrspMix);
      const sold = y.events.includes("home-sold");
      const growthNonreg = (prevBalances.nonreg - y.withdrawals.nonreg + y.contributions.nonreg) * b(nrMix);
      const homeGrowth = sold ? 0 : prevBalances.home * home.appreciationRate;
      const mres = mortgageYear({
        balance: prevBalances.debt,
        annualRate: debt.rate,
        monthlyPayment: debt.monthlyPayment,
      });
      const interest = mres.interest; // prepay (savings.mortgage) applies after the month loop

      const inflows =
        y.income.employment +
        y.income.cpp +
        y.income.oas +
        y.income.other +
        y.income.gis +
        growthTfSa +
        growthRrsp +
        growthNonreg +
        homeGrowth;
      const outflows = y.expenses - y.shortfall + y.tax.total + interest;

      const expectedDebt = Math.max(0, mres.endBalance - y.savings.mortgage);
      const expectedHome = sold ? 0 : prevBalances.home * (1 + home.appreciationRate);
      // No negative balances.
      expect(y.balances.tfsa).toBeGreaterThanOrEqual(-0.005);
      expect(y.balances.rrsp).toBeGreaterThanOrEqual(-0.005);
      expect(y.balances.nonreg).toBeGreaterThanOrEqual(-0.005);
      expect(y.balances.cash).toBeGreaterThanOrEqual(-0.005);
      expect(y.balances.debt).toBeGreaterThanOrEqual(-0.005);
      expect(y.balances.debt).toBeCloseTo(expectedDebt, 0);
      expect(y.balances.home).toBeCloseTo(expectedHome, 0);

      const expectedNW = prevNW + inflows - outflows;
      // Within the plan's $1 storage rounding (per-year cent rounding across ~5 balances
      // can accumulate to a few cents; $1 is the pinned tolerance).
      expect(Math.abs(y.netWorth - expectedNW)).toBeLessThanOrEqual(1);

      prevBalances = y.balances;
      prevNW = y.netWorth;
    }
    expect(out.summary.success).toBe(true);
  });
});

describe("runMonteCarlo — wired to the real stepper (Task 12)", () => {
  it("same seed reproduces an identical aggregate over the real simulation", () => {
    const p = makePlan();
    const scenario: Scenario = {
      ...detScenario(65, MIXED_RETURNS),
      simMode: "montecarlo",
      mcConfig: { runs: 4, stdDev: { equity: 0.1, bond: 0.05, cash: 0.02 }, seed: 2026 },
    };
    const a = runMonteCarlo(p, scenario, tables);
    const b = runMonteCarlo(p, scenario, tables);
    expect(b).toEqual(a);
    expect(a.successRate).toBeGreaterThanOrEqual(0);
    expect(a.successRate).toBeLessThanOrEqual(1);
  });
});
