import { describe, expect, it } from "vitest";
import { buildDeterministicReturns, simulate, validatePlan, type Plan, type Scenario } from "../src";

const returns = { equity: 0, bond: 0, cash: 0 };
const mix = { equity: 0, bond: 0, cash: 1 };
const scenario: Scenario = {
  id: "base",
  name: "Base",
  simMode: "deterministic",
  retirementAge: 66,
  returnAssumptions: returns,
  withdrawalOrder: ["nonreg", "tfsa", "rrsp"],
  benefits: { cpp: false, oas: false, gis: false },
};
const account = (id: string, type: "rrsp" | "tfsa" | "nonreg", balance = 0, extra = {}) =>
  ({ id, type, balance, assetMix: mix, ...extra }) as const;

function plan(overrides: Partial<Plan> = {}): Plan {
  return {
    profile: { currentAge: 40, endAge: 42, birthYear: 1986, province: "ON" },
    accounts: [account("A", "rrsp"), account("B", "rrsp"), account("taxable", "nonreg")],
    assets: [],
    debts: [],
    incomes: [{ id: "salary", kind: "employment", annualAmount: 150_000, startAge: 40, raiseRate: 0 }],
    expenses: [{ id: "living", annualAmount: 40_000, startAge: 40, inflationRate: 0 }],
    savingsPolicy: [],
    rrspDeductionLimit: 50_000,
    ...overrides,
  };
}

function run(input: Plan) {
  const { currentAge, endAge } = input.profile;
  return simulate(input, scenario, buildDeterministicReturns(returns, currentAge, endAge)).years;
}

const byId = (year: ReturnType<typeof run>[number]) =>
  Object.fromEntries((year.accountBreakdown ?? []).map((detail) => [detail.id, detail]));

describe("savings steps with a destination account", () => {
  it("lands every year in the chosen RRSP while employment deposits go to theirs, sharing one room", () => {
    const input = plan({
      savingsPolicy: [{ id: "a", target: "rrsp", priority: 1, perYearCap: 10_000, accountId: "A" }],
    });
    input.incomes[0]!.employmentContribution = {
      accountId: "B",
      personal: { mode: "fixed", value: 4_000 },
      company: { mode: "match", value: 1 },
    };
    const years = run(input);
    for (const year of years) {
      const accounts = byId(year);
      expect(accounts.A).toMatchObject({ contributions: 10_000 });
      expect(accounts.B).toMatchObject({ contributions: 8_000, employerRrspMatch: 4_000 });
      expect(year.contributions.rrsp).toBe(18_000);
    }
    expect(years[0]!.rrspRoom).toBe(50_000 - 18_000 + 27_720);
  });

  it("keeps spreading by balance when no account is chosen", () => {
    const input = plan({ savingsPolicy: [{ id: "all", target: "rrsp", priority: 1, perYearCap: 9_000 }] });
    input.accounts = [account("A", "rrsp", 1_000), account("B", "rrsp", 2_000), account("taxable", "nonreg")];
    const accounts = byId(run(input)[0]!);
    expect(accounts.A!.contributions).toBe(3_000);
    expect(accounts.B!.contributions).toBe(6_000);
  });

  it("combines targeted and spread steps of the same type", () => {
    const input = plan({
      savingsPolicy: [
        { id: "a", target: "rrsp", priority: 1, perYearCap: 5_000, accountId: "A" },
        { id: "all", target: "rrsp", priority: 2, perYearCap: 3_000 },
      ],
    });
    input.accounts = [account("A", "rrsp", 0), account("B", "rrsp", 1_000), account("taxable", "nonreg")];
    const accounts = byId(run(input)[0]!);
    // The spread step weighs balances before the targeted deposit lands: B holds all of it.
    expect(accounts.A!.contributions).toBe(5_000);
    expect(accounts.B!.contributions).toBe(3_000);
  });

  it("books a legacy match from a targeted step in that account", () => {
    const input = plan({
      savingsPolicy: [
        { id: "m", target: "rrsp-match", priority: 1, perYearCap: 2_000, matchRate: 0.5, accountId: "B" },
      ],
    });
    input.accounts = [account("A", "rrsp", 5_000), account("B", "rrsp", 0), account("taxable", "nonreg")];
    const year = run(input)[0]!;
    expect(byId(year).A).toMatchObject({ contributions: 0 });
    expect(byId(year).A!.employerRrspMatch).toBeUndefined();
    expect(byId(year).B).toMatchObject({ contributions: 3_000, employerRrspMatch: 1_000 });
  });

  it("targets one TFSA among several", () => {
    const input = plan({
      savingsPolicy: [{ id: "t", target: "tfsa", priority: 1, perYearCap: 4_000, accountId: "t2" }],
    });
    input.accounts = [account("t1", "tfsa", 10_000), account("t2", "tfsa", 0), account("taxable", "nonreg")];
    const accounts = byId(run(input)[0]!);
    expect(accounts.t1!.contributions).toBe(0);
    expect(accounts.t2!.contributions).toBe(4_000);
  });

  it("skips a step whose RRSP has converted and lets the surplus flow on, without a warning", () => {
    const input = plan({
      savingsPolicy: [{ id: "a", target: "rrsp", priority: 1, perYearCap: 10_000, accountId: "A" }],
    });
    input.profile = { currentAge: 60, endAge: 61, birthYear: 1966, province: "ON" };
    input.incomes[0]!.startAge = 60;
    input.expenses[0]!.startAge = 60;
    input.accounts = [
      account("A", "rrsp", 1_000, { rrifConversionAge: 55 }),
      account("B", "rrsp"),
      account("taxable", "nonreg"),
    ];
    const year = run(input)[0]!;
    expect(year.contributions.rrsp).toBe(0);
    expect(byId(year).taxable!.contributions).toBeGreaterThan(0);
    expect(year.warnings).not.toContainEqual(expect.stringContaining("Savings step 1"));
  });

  it("warns and skips when the chosen account is missing or of another type", () => {
    for (const accountId of ["deleted", "taxable"]) {
      const input = plan({ savingsPolicy: [{ id: "a", target: "rrsp", priority: 1, perYearCap: 10_000, accountId }] });
      const year = run(input)[0]!;
      expect(year.contributions.rrsp).toBe(0);
      expect(year.warnings).toContainEqual(
        expect.stringContaining("Savings step 1: the selected RRSP account is unavailable"),
      );
    }
  });

  it("rejects a destination account on a mortgage prepayment step", () => {
    const input = plan({ savingsPolicy: [{ id: "p", target: "mortgage-prepay", priority: 1, accountId: "A" }] });
    expect(validatePlan(input)).toContainEqual(expect.stringContaining("cannot target an account"));
  });
});
