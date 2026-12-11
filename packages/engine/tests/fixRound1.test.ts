import { describe, expect, it } from "vitest";
import tablesJson from "../data/tax/ca-2026.json";
import { loadTables } from "../src/tax/tables";
import { federalTax, taxableIncome, type IncomeForTax } from "../src/tax/federal";
import { ontarioTax } from "../src/tax/ontario";
import { buildDeterministicReturns } from "../src/returns/deterministic";
import { simulate } from "../src/simulate";
import { mortgageYear, periodicRate } from "../src/mortgage";
import type { AccountPlan, AssetPlan, Plan, Scenario } from "../src/types";

const tables = loadTables(tablesJson);
const cashMix = { equity: 0, bond: 0, cash: 1 };

function scenario(order: Scenario["withdrawalOrder"] = ["nonreg", "tfsa", "rrsp"]): Scenario {
  return {
    id: "s",
    name: "S",
    simMode: "deterministic",
    retirementAge: 99,
    returnAssumptions: { equity: 0, bond: 0, cash: 0 },
    withdrawalOrder: order,
    benefits: { cpp: false, oas: false, gis: false },
  };
}

function basePlan(currentAge: number, endAge: number, edit: (plan: Plan) => void): Plan {
  const plan: Plan = {
    profile: { currentAge, endAge, birthYear: 2026 - currentAge, province: "ON" },
    accounts: [],
    assets: [],
    debts: [],
    incomes: [],
    expenses: [],
    savingsPolicy: [],
  };
  edit(plan);
  return plan;
}

function run(plan: Plan, order?: Scenario["withdrawalOrder"], returns = { equity: 0, bond: 0, cash: 0 }) {
  const { currentAge, endAge } = plan.profile;
  return simulate(plan, scenario(order), buildDeterministicReturns(returns, currentAge, endAge), tables).years;
}

const income = (overrides: Partial<IncomeForTax>): IncomeForTax => ({
  employmentIncome: 0,
  otherTaxableIncome: 0,
  rrspWithdrawals: 0,
  pensionEligibleIncome: 0,
  capitalGains: 0,
  dividendsEligible: 0,
  age: 66,
  ...overrides,
});

describe("F3 adjusted cost base with market growth (CRA T4037: growth does not change ACB)", () => {
  it("realizes gains against an ACB that stays at cost while the market grows 5% a year", () => {
    // Non-registered 100,000 with ACB 60,000, 5% growth, expenses of 20,000 paid by draws (no tax: gains are small).
    const plan = basePlan(50, 52, (p) => {
      p.accounts = [{ id: "nr", type: "nonreg", balance: 100_000, bookValue: 60_000, assetMix: cashMix }];
      p.expenses = [{ id: "e", annualAmount: 20_000, startAge: 50, inflationRate: 0 }];
    });
    const years = run(plan, ["nonreg", "tfsa", "rrsp"], { equity: 0, bond: 0, cash: 0.05 });
    expect(years[0]!.withdrawals.nonreg).toBeCloseTo(20_000, 2);
    expect(years[1]!.withdrawals.nonreg).toBeCloseTo(20_000, 2);
    // Year 1: value 100,000, ACB 60,000 -> gain 20,000 x 0.4 = 8,000, taxable 4,000.
    expect(years[0]!.taxableIncome).toBeCloseTo(4_000, 2);
    // Year 2: value (80,000 x 1.05) = 84,000, ACB 60,000 x 0.8 = 48,000 -> gain 20,000 x (1 - 48/84) = 8,571.43, taxable 4,285.71.
    expect(years[1]!.taxableIncome).toBeCloseTo(4_285.71, 2);
  });

  it("puts a sale deposit into the ACB at par", () => {
    // Other asset sold at its entered value: no gain, the 100,000 deposit has ACB 100,000, so later draws realize nothing.
    const asset: AssetPlan = {
      id: "cabin",
      kind: "other",
      value: 100_000,
      appreciationRate: 0,
      sellEvent: { age: 50, costsPct: 0 },
    };
    const plan = basePlan(50, 52, (p) => {
      p.accounts = [{ id: "nr", type: "nonreg", balance: 0, bookValue: 0, assetMix: cashMix }];
      p.assets = [asset];
      p.expenses = [{ id: "e", annualAmount: 10_000, startAge: 51, inflationRate: 0 }];
    });
    const years = run(plan);
    expect(years[0]!.cashflow?.assetSaleToNonreg).toBe(100_000);
    expect(years[1]!.withdrawals.nonreg).toBeCloseTo(10_000, 2);
    expect(years[1]!.taxableIncome).toBe(0);
  });
});

describe("F6 other-asset sale does not repay the mortgage", () => {
  it("leaves the mortgage balance and omits mortgagePayoffFromSale", () => {
    const plan = basePlan(50, 52, (p) => {
      p.accounts = [{ id: "nr", type: "nonreg", balance: 0, assetMix: cashMix }];
      p.assets = [
        { id: "cabin", kind: "other", value: 100_000, appreciationRate: 0, sellEvent: { age: 50, costsPct: 0 } },
      ];
      p.debts = [
        {
          id: "m",
          kind: "mortgage",
          rate: 0.03,
          termYears: 5,
          amortizationYears: 25,
          balance: 50_000,
          monthlyPayment: 300,
        },
      ];
    });
    const year = run(plan)[0]!;
    expect(year.cashflow?.mortgagePayoffFromSale).toBeUndefined();
    expect(year.mortgageBreakdown?.openingBalance).toBe(50_000);
    expect(year.balances.debt).toBeGreaterThan(40_000);
  });
});

describe("periodicRate (rules-delta F10 worked example)", () => {
  it("converts a 5% nominal semi-annual rate to the payment period", () => {
    expect(periodicRate(0.05, 12)).toBeCloseTo(0.0041239, 7);
    expect(Math.pow(1 + periodicRate(0.05, 12), 12)).toBeCloseTo(1.050625, 8);
    expect(periodicRate(0, 12)).toBe(0);
    expect(Math.pow(1 + periodicRate(0.05, 26), 26)).toBeCloseTo(1.050625, 8);
    expect(Math.pow(1 + periodicRate(0.05, 52), 52)).toBeCloseTo(1.050625, 8);
  });

  it("pins one year of interest on 100,000 at 5% with no payment to 5,062.50", () => {
    const year = mortgageYear({ balance: 100_000, annualRate: 0.05, monthlyPayment: 0, paymentsPerYear: 12 });
    expect(year.endBalance).toBeCloseTo(105_062.5, 2);
    expect(year.interest).toBeCloseTo(5_062.5, 2);
  });
});

describe("F1 uncapped savings step: deposit = surplus after tax on the deducted income", () => {
  it("solves the deduction fixed point", () => {
    const plan = basePlan(40, 41, (p) => {
      p.accounts = [{ id: "r", type: "rrsp", balance: 0, assetMix: cashMix }];
      p.incomes = [{ id: "pay", kind: "employment", annualAmount: 75_000, startAge: 40, raiseRate: 0 }];
      p.expenses = [{ id: "e", annualAmount: 40_000, startAge: 40, inflationRate: 0 }];
      p.savingsPolicy = [{ id: "rrsp", target: "rrsp", priority: 1 }];
      p.rrspDeductionLimit = 30_000;
    });
    const year = run(plan)[0]!;
    // Independent bisection on f(d) = 75,000 - 40,000 - tax(75,000 deducted d) - d (the surplus left after depositing d).
    const tax = (deposit: number) => {
      const inc = income({ employmentIncome: 75_000, employmentRrspDeduction: deposit, age: 40 });
      return federalTax(inc, tables).tax + ontarioTax(inc, tables).total;
    };
    let low = 0;
    let high = 30_000;
    for (let i = 0; i < 80; i++) {
      const mid = (low + high) / 2;
      if (35_000 - tax(mid) - mid > 0) low = mid;
      else high = mid;
    }
    expect(year.contributions.rrsp).toBeLessThan(30_000); // the iteration, not the room, binds
    expect(year.contributions.rrsp).toBeCloseTo(low, 1);
    expect(year.taxableIncome).toBeCloseTo(75_000 - year.contributions.rrsp, 2);
    expect(year.warnings.some((w) => w.includes("did not settle"))).toBe(false);
  });
});

describe("F5 pension credit eligibility (CRA line 31400): negative cases", () => {
  const rrsp = (id: string, balance: number, rrifConversionAge?: number): AccountPlan => ({
    id,
    type: "rrsp",
    balance,
    assetMix: cashMix,
    ...(rrifConversionAge === undefined ? {} : { rrifConversionAge }),
  });
  const plan = (age: number, accounts: AccountPlan[]) =>
    basePlan(age, age + 1, (p) => {
      p.accounts = accounts;
      p.expenses = [{ id: "e", annualAmount: 30_000, startAge: age, inflationRate: 0 }];
    });
  const taxWith = (age: number, withdrawal: number, pensionEligibleIncome: number) => {
    const inc = income({ rrspWithdrawals: withdrawal, pensionEligibleIncome, age });
    return {
      federal: federalTax(inc, tables).tax,
      ontario: ontarioTax(inc, tables).total,
      taxable: taxableIncome(inc),
    };
  };

  it("gives no credit for a plain RRSP draw at 66 (account not converted)", () => {
    const year = run(plan(66, [rrsp("r", 400_000)]), ["rrsp", "tfsa", "nonreg"])[0]!;
    const expected = taxWith(66, year.withdrawals.rrsp, 0);
    expect(year.withdrawals.rrsp).toBeGreaterThan(30_000);
    expect(year.tax.federal).toBeCloseTo(expected.federal, 2);
    expect(year.tax.provincial + year.tax.surtax - year.tax.ontarioTaxReduction!).toBeCloseTo(
      expected.ontario - year.tax.ontarioHealthPremium! + year.tax.ontarioLift!,
      2,
    );
  });

  it("gives no credit for a converted account at 64 (under 65)", () => {
    const year = run(plan(64, [rrsp("r", 400_000, 55)]), ["rrsp", "tfsa", "nonreg"])[0]!;
    expect(year.rrifMinimumWithdrawal).toBeGreaterThan(0);
    expect(year.tax.federal).toBeCloseTo(taxWith(64, year.withdrawals.rrsp, 0).federal, 1);
  });

  it("counts only the converted share of a discretionary draw at 66", () => {
    const year = run(plan(66, [rrsp("rrif", 10_000, 55), rrsp("plain", 200_000)]), ["rrsp", "tfsa", "nonreg"])[0]!;
    // Jan-1 age 65 -> factor 1/25: minimum 400 on the converted 10,000; after it 9,600 of 209,600 is converted.
    expect(year.rrifMinimumWithdrawal).toBeCloseTo(400, 2);
    const w = year.withdrawals.rrsp;
    expect(w).toBeGreaterThan(400);
    const eligible = 400 + (w - 400) * (9_600 / 209_600); // under the $2,000 federal cap
    expect(eligible).toBeLessThan(2_000);
    expect(year.tax.federal).toBeCloseTo(taxWith(66, w, eligible).federal, 1);
    expect(Math.abs(year.tax.federal - taxWith(66, w, w).federal)).toBeGreaterThan(5);
  });
});

describe("RRSP room accrual at 71 and 72 (F12: new room only while age <= 71)", () => {
  it("adds 18% of earned income at 70 and 71 but not at 72", () => {
    const plan = basePlan(70, 73, (p) => {
      p.accounts = [{ id: "r", type: "rrsp", balance: 0, assetMix: cashMix }];
      p.incomes = [{ id: "pay", kind: "employment", annualAmount: 50_000, startAge: 70, raiseRate: 0 }];
    });
    const rooms = run(plan).map((y) => y.rrspRoom);
    expect(rooms).toEqual([9_000, 18_000, 18_000, 18_000]);
  });
});

describe("D6 warning when the first-year RRSP step lands $0 because room is $0", () => {
  const build = (limit?: number) =>
    basePlan(40, 41, (p) => {
      p.accounts = [{ id: "r", type: "rrsp", balance: 0, assetMix: cashMix }];
      p.incomes = [{ id: "pay", kind: "employment", annualAmount: 80_000, startAge: 40, raiseRate: 0 }];
      p.savingsPolicy = [{ id: "rrsp", target: "rrsp", priority: 1 }];
      if (limit !== undefined) p.rrspDeductionLimit = limit;
    });
  const note = "RRSP deduction limit is $0";

  it("warns once in the first year only", () => {
    const years = run(build());
    expect(years[0]!.warnings.filter((w) => w.includes(note))).toHaveLength(1);
    expect(years[1]!.warnings.some((w) => w.includes(note))).toBe(false);
  });

  it("is silent when a limit is entered", () => {
    expect(run(build(20_000))[0]!.warnings.some((w) => w.includes(note))).toBe(false);
  });
});

describe("D11: a dust RRSP balance counts as no balance for the converted share", () => {
  const dust = (first: number, second: number) =>
    basePlan(72, 74, (p) => {
      const rrif = (id: string, balance: number): AccountPlan => ({ id, type: "rrsp", balance, assetMix: cashMix });
      p.accounts = [rrif("a", first), rrif("b", second), { id: "t", type: "tfsa", balance: 40_000, assetMix: cashMix }];
      p.incomes = [{ id: "o", kind: "other", annualAmount: 60_000, startAge: 72, raiseRate: 0 }];
      p.expenses = [{ id: "e", annualAmount: 50_000, startAge: 72, inflationRate: 0 }];
    });

  it("gives the same marginal rate for $0.05 and $0 of RRIF balance", () => {
    const withDust = run(dust(0.03, 0.02))[0]!.tax.marginalRate;
    const none = run(dust(0, 0))[0]!.tax.marginalRate;
    expect(withDust).toBeCloseTo(none, 6);
  });

  it("still uses the converted share once at least $1.00 remains after the minimums", () => {
    const real = run(dust(1_500, 1_500))[0]!.tax.marginalRate;
    const none = run(dust(0, 0))[0]!.tax.marginalRate;
    expect(real).toBeLessThan(none); // the extra $100 earns pension credit while eligible income is under the cap
  });
});

describe("D12: the full-RRSP refund and RRSP conversion", () => {
  const refundPlan = (accounts: AccountPlan[]) =>
    basePlan(60, 65, (p) => {
      p.accounts = accounts;
      p.incomes = [
        { id: "pay", kind: "employment", annualAmount: 80_000, startAge: 60, endAge: 64, raiseRate: 0 },
        {
          id: "refund",
          kind: "tax-refund",
          annualAmount: 0,
          startAge: 60,
          raiseRate: 0,
          assumeFullRrspContribution: true,
        },
      ];
      p.expenses = [{ id: "e", annualAmount: 50_000, startAge: 60, inflationRate: 0 }];
      p.rrspDeductionLimit = 20_000;
    });
  const rrsp = (rrifConversionAge?: number): AccountPlan => ({
    id: "r",
    type: "rrsp",
    balance: 0,
    assetMix: cashMix,
    ...(rrifConversionAge === undefined ? {} : { rrifConversionAge }),
  });

  it("pays no refund once every RRSP account has converted (converted at 56, salary at 60 to 64)", () => {
    const years = run(refundPlan([rrsp(56)]));
    for (const year of years.slice(0, 5)) expect(year.taxRefund ?? 0).toBe(0);
  });

  it("pays the refund while an RRSP account is unconverted and stops after it converts", () => {
    const years = run(refundPlan([rrsp(62)])); // converts at the end of 62
    expect(years[0]!.taxRefund).toBeGreaterThan(0);
    expect(years[2]!.taxRefund).toBeGreaterThan(0); // age 62: still unconverted
    expect(years[3]!.taxRefund ?? 0).toBe(0); // age 63: converted
  });

  it("still pays the refund when there is no RRSP account at all (a hypothetical deduction, not a deposit)", () => {
    const years = run(refundPlan([]));
    expect(years[0]!.taxRefund).toBeGreaterThan(0);
  });
});

describe("D13: the first-year RRSP warning needs room to be the binding constraint", () => {
  const note = "RRSP deduction limit is $0";
  const noSurplus = (limit?: number) =>
    basePlan(40, 41, (p) => {
      p.accounts = [{ id: "r", type: "rrsp", balance: 0, assetMix: cashMix }];
      p.incomes = [{ id: "pay", kind: "employment", annualAmount: 60_000, startAge: 40, raiseRate: 0 }];
      p.expenses = [{ id: "e", annualAmount: 60_000, startAge: 40, inflationRate: 0 }]; // expenses plus tax exceed pay
      p.savingsPolicy = [{ id: "rrsp", target: "rrsp", priority: 1 }];
      if (limit !== undefined) p.rrspDeductionLimit = limit;
    });

  it("is silent when there is no surplus, so a limit would change nothing", () => {
    const year = run(noSurplus())[0]!;
    expect(year.contributions.rrsp).toBe(0);
    expect(year.warnings.some((w) => w.includes(note))).toBe(false);
    expect(run(noSurplus(50_000))[0]!.contributions.rrsp).toBe(0); // the limit really would not help
  });

  it("is silent when a step needs no RRSP room because its cap is zero", () => {
    const plan = noSurplus();
    plan.expenses[0]!.annualAmount = 10_000;
    plan.savingsPolicy = [{ id: "rrsp", target: "rrsp", priority: 1, perYearCap: 0 }];
    expect(run(plan)[0]!.warnings.some((w) => w.includes(note))).toBe(false);
  });
});

describe("D11 boundary: $0.99 versus $1.00 left after the minimums (age 72, minimum factor 0.0528)", () => {
  const plan = (rrifBalance: number) =>
    basePlan(72, 74, (p) => {
      p.accounts = [
        { id: "a", type: "rrsp", balance: rrifBalance, assetMix: cashMix },
        { id: "t", type: "tfsa", balance: 40_000, assetMix: cashMix },
      ];
      p.incomes = [{ id: "o", kind: "other", annualAmount: 60_000, startAge: 72, raiseRate: 0 }];
      p.expenses = [{ id: "e", annualAmount: 50_000, startAge: 72, inflationRate: 0 }];
    });
  const marginal = (balance: number) => run(plan(balance))[0]!.tax.marginalRate;

  it("treats $1.05 (0.99 left after the minimum) as no balance and $1.06 (1.00 left) as a real one", () => {
    // 1.05 x (1 - 0.0528) = 0.9946 < 1; 1.06 x (1 - 0.0528) = 1.0040 >= 1.
    expect(marginal(1.05)).toBeCloseTo(marginal(0), 6);
    expect(marginal(1.06)).toBeCloseTo(marginal(1_000), 6);
    expect(marginal(1.06)).toBeLessThan(marginal(1.05) - 0.1); // a cliff of about 0.19 at $1.00 (documented model edge)
  });
});
