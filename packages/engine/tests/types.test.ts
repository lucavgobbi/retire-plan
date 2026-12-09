import { describe, expect, it } from "vitest";
import { MAX_END_AGE, validatePlan } from "../src/types";
import { makePlan } from "./fixtures";

describe("validatePlan", () => {
  it("accepts the minimal valid plan fixture with no errors", () => {
    expect(validatePlan(makePlan())).toEqual([]);
  });

  it("rejects a non-positive currentAge", () => {
    const plan = makePlan();
    plan.profile.currentAge = 0;
    const errors = validatePlan(plan);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some((e) => e.includes("currentAge"))).toBe(true);
  });

  it("rejects endAge <= currentAge", () => {
    const plan = makePlan();
    plan.profile.endAge = plan.profile.currentAge;
    const errors = validatePlan(plan);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some((e) => e.includes("endAge"))).toBe(true);
  });

  it("rejects a negative account balance", () => {
    const plan = makePlan();
    plan.accounts[0]!.balance = -1;
    const errors = validatePlan(plan);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some((e) => e.includes("balance") && e.includes("rrsp-1"))).toBe(true);
  });

  it("accepts explicit non-reg ACB above market for an unrealized-loss position", () => {
    const plan = makePlan();
    const nonreg = plan.accounts.find((a) => a.type === "nonreg")!;
    nonreg.bookValue = nonreg.balance + 5_000;
    expect(validatePlan(plan)).toEqual([]);
  });

  it("rejects invalid ACB on a non-reg account and bookValue on registered accounts", () => {
    const plan = makePlan();
    plan.accounts.find((a) => a.type === "nonreg")!.bookValue = -1;
    plan.accounts.find((a) => a.type === "rrsp")!.bookValue = 10;
    const errors = validatePlan(plan);
    expect(errors).toHaveLength(2);
    expect(errors.every((e) => e.includes("bookValue"))).toBe(true);
  });

  it("rejects an assetMix whose components do not each stay >= 0 and sum to 1 within 0.001", () => {
    const plan = makePlan();
    plan.accounts[0]!.assetMix = { equity: 0.9, bond: 0.3, cash: -0.2 };
    const errors = validatePlan(plan);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some((e) => e.includes("assetMix") && e.includes("rrsp-1"))).toBe(true);
  });

  it("rejects a mortgage with non-positive balance or payment", () => {
    const plan = makePlan();
    plan.debts[0]!.monthlyPayment = 0;
    const errors = validatePlan(plan);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some((e) => e.includes("monthlyPayment") && e.includes("mortgage-1"))).toBe(true);
  });

  it("accepts biweekly and weekly mortgage payment frequencies", () => {
    const plan = makePlan();
    plan.debts[0]!.paymentFrequency = "biweekly";
    const biweekly = makePlan();
    biweekly.debts[0]!.paymentFrequency = "weekly";
    expect(validatePlan(plan)).toEqual([]);
    expect(validatePlan(biweekly)).toEqual([]);
  });

  it("rejects an unknown mortgage payment frequency", () => {
    const plan = makePlan();
    plan.debts[0]!.paymentFrequency = "daily" as never;
    const errors = validatePlan(plan);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some((e) => e.includes("paymentFrequency") && e.includes("mortgage-1"))).toBe(true);
  });

  it("rejects an income that ends before it starts", () => {
    const plan = makePlan();
    plan.incomes[0]!.endAge = plan.incomes[0]!.startAge - 1;
    const errors = validatePlan(plan);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some((e) => e.includes("salary") && e.includes("endAge"))).toBe(true);
  });

  it("rejects an inconsistent savings/withdrawal target", () => {
    const plan = makePlan();
    // PerYearCap must not be negative on a policy step
    plan.savingsPolicy[0]!.perYearCap = -100;
    const errors = validatePlan(plan);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some((e) => e.includes("save-tfsa") && e.includes("perYearCap"))).toBe(true);
  });

  it("rejects a second mortgage", () => {
    const plan = makePlan();
    plan.debts.push({ ...plan.debts[0]!, id: "mortgage-2" });
    expect(validatePlan(plan).some((e) => e.includes("2 mortgages") && e.includes("only one"))).toBe(true);
  });

  it("accepts the maximum end age and rejects the next one", () => {
    const plan = makePlan();
    plan.profile.endAge = MAX_END_AGE;
    expect(validatePlan(plan)).toEqual([]);
    plan.profile.endAge = MAX_END_AGE + 1;
    expect(validatePlan(plan).some((e) => e.includes("endAge") && e.includes(String(MAX_END_AGE)))).toBe(true);
  });

  it("rejects negative income and expense amounts", () => {
    const plan = makePlan();
    plan.expenses.push({ id: "bad-expense", annualAmount: -1, startAge: 50, inflationRate: 0 });
    plan.incomes.push({ id: "bad-income", kind: "other", annualAmount: -1, startAge: 50, raiseRate: 0 });
    const errors = validatePlan(plan);
    expect(errors.some((e) => e.includes('Expense "bad-expense" annualAmount'))).toBe(true);
    expect(errors.some((e) => e.includes('Income "bad-income" annualAmount'))).toBe(true);
  });

  it("allows growth rates down to -100% and rejects anything below", () => {
    const plan = makePlan();
    plan.expenses.push({ id: "e", annualAmount: 1, startAge: 50, inflationRate: -1 });
    plan.incomes.push({ id: "i", kind: "other", annualAmount: 1, startAge: 50, raiseRate: -1 });
    plan.assets.push({ id: "a", kind: "other", value: 1, appreciationRate: -1 });
    expect(validatePlan(plan)).toEqual([]);
    plan.expenses[plan.expenses.length - 1]!.inflationRate = -1.01;
    plan.incomes[plan.incomes.length - 1]!.raiseRate = -1.01;
    plan.assets[plan.assets.length - 1]!.appreciationRate = -1.01;
    const errors = validatePlan(plan);
    expect(errors.some((e) => e.includes("inflationRate"))).toBe(true);
    expect(errors.some((e) => e.includes("raiseRate"))).toBe(true);
    expect(errors.some((e) => e.includes("appreciationRate"))).toBe(true);
  });
});
