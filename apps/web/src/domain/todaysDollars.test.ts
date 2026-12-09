import { describe, expect, it } from "vitest";
import type { YearResult } from "@retire-plan/engine";
import { makeSamplePlan } from "../data/samplePlan";
import { aggregateCashflow, cashflowYears } from "../views/projection/cashflow/cashflowData";
import { DEFAULT_SCENARIO_BASE } from "./defaults";
import { resolveScenario, runScenario } from "./run";
import { DEFAULT_TODAYS_DOLLARS_INFLATION, displayRun, dollarBasisOf, toTodaysDollars } from "./todaysDollars";
import type { RunRecord, Workspace } from "./types";

function runOf(plan = makeSamplePlan()): RunRecord {
  const scenario = resolveScenario(null, DEFAULT_SCENARIO_BASE);
  const { result, analysis } = runScenario(plan, scenario);
  return {
    id: "run",
    planId: "plan",
    scenarioId: null,
    scenario,
    result,
    ...(analysis && { analysis }),
    createdAt: "2026-12-08T00:00:00Z",
    birthYear: plan.profile.birthYear,
  };
}

/** A plan that keeps surplus as idle cash carried from year to year. */
function idleCashRun(): RunRecord {
  const plan = makeSamplePlan();
  plan.accounts = [];
  plan.assets = [];
  plan.debts = [];
  plan.savingsPolicy = [];
  return runOf(plan);
}

describe("today's dollars conversion", () => {
  it("keeps the first projection year unchanged and deflates later years by compound inflation", () => {
    const run = runOf();
    const real = toTodaysDollars(run, 0.02);
    const [first, , third] = run.result.years;
    expect(real.result.years[0]!.netWorth).toBe(first!.netWorth);
    expect(real.result.years[2]!.netWorth).toBeCloseTo(third!.netWorth / 1.02 ** 2, 6);
    expect(real.result.years[2]!.tax.total).toBeCloseTo(third!.tax.total / 1.02 ** 2, 6);
    expect(real.result.years[2]!.balances.rrsp).toBeCloseTo(third!.balances.rrsp / 1.02 ** 2, 6);
  });

  it("leaves ages, rates, source indexes and text untouched", () => {
    const run = runOf();
    const real = toTodaysDollars(run, 0.03);
    const year = run.result.years[10]!;
    const converted = real.result.years[10]!;
    expect(converted.age).toBe(year.age);
    expect(converted.tax.marginalRate).toBe(year.tax.marginalRate);
    expect(converted.events).toEqual(year.events);
    expect(converted.warnings).toEqual(year.warnings);
    expect(converted.incomeBreakdown?.map((item) => [item.id, item.kind, item.sourceIndex])).toEqual(
      year.incomeBreakdown?.map((item) => [item.id, item.kind, item.sourceIndex]),
    );
  });

  it("converts the final net worth summary and never mutates the stored run", () => {
    const run = runOf();
    const before = structuredClone(run);
    const real = toTodaysDollars(run, 0.02);
    const span = run.result.years.at(-1)!.age - run.result.years[0]!.age;
    expect(real.result.summary.finalNetWorth).toBeCloseTo(run.result.summary.finalNetWorth / 1.02 ** span, 6);
    expect(real.result.summary.success).toBe(run.result.summary.success);
    expect(run).toEqual(before);
  });

  it("converts Monte Carlo percentiles by age and keeps rates and counts", () => {
    const run = runOf();
    const firstAge = run.result.years[0]!.age;
    run.analysis = {
      mode: "montecarlo",
      successRate: 0.9,
      percentileNetWorth: { p10: 100, p50: 200, p90: 300 },
      representativeRun: 4,
      annualStats: [
        { age: firstAge + 1, netWorth: { p10: 102, p50: 204, p90: 306 }, shortfallRate: 0.1, sampleCount: 50 },
      ],
    };
    const real = toTodaysDollars(run, 0.02);
    expect(real.analysis).toMatchObject({ successRate: 0.9, representativeRun: 4 });
    const stats = real.analysis?.mode === "montecarlo" ? real.analysis.annualStats![0]! : undefined;
    expect(stats?.netWorth.p50).toBeCloseTo(200, 6);
    expect(stats).toMatchObject({ shortfallRate: 0.1, sampleCount: 50 });
  });

  it("returns nominal runs unchanged when the toggle is off or inflation is zero", () => {
    const run = runOf();
    expect(displayRun(run, { todaysDollars: false, inflationRate: 0.02 })).toBe(run);
    expect(toTodaysDollars(run, 0)).toBe(run);
  });

  it("reads the workspace preference with a 2% default", () => {
    expect(dollarBasisOf({} as Workspace)).toEqual({
      todaysDollars: false,
      inflationRate: DEFAULT_TODAYS_DOLLARS_INFLATION,
    });
    expect(dollarBasisOf({ projectionTodaysDollars: true, projectionInflationRate: 0.03 } as Workspace)).toEqual({
      todaysDollars: true,
      inflationRate: 0.03,
    });
  });

  it("values opening idle cash at last year's prices so carried balances match", () => {
    const real = toTodaysDollars(idleCashRun(), 0.02).result.years;
    const pairs = real
      .slice(1)
      .map((year, index) => [real[index]!.cashflow!.closingIdleCash, year.cashflow!.openingIdleCash]);
    expect(pairs.some(([closing]) => closing! > 0)).toBe(true);
    for (const [closing, opening] of pairs) expect(opening).toBe(closing);
  });

  it("keeps the cashflow diagram reconciled and shows idle cash lost to inflation", () => {
    const run = idleCashRun();
    const birthYear = run.birthYear!;
    const calendarYears = cashflowYears(run.result.years, birthYear);
    const range = { startYear: calendarYears[0]!, endYear: calendarYears.at(-1)! };
    const real = toTodaysDollars(run, 0.02);
    const data = aggregateCashflow(real.result.years, birthYear, range, false, true);
    const ids = (flows: { id: string }[]) => flows.map((flow) => flow.id);
    expect(data.unavailableYears).toBe(0);
    expect(data.unreconciledSourceCents).toBe(0);
    expect(data.unreconciledUseCents).toBe(0);
    expect(ids(data.sources)).not.toContain("opening-cash");
    expect(ids(data.uses)).not.toContain("closing-cash");
    const inflation = data.uses.find((flow) => flow.id === "idle-cash-inflation");
    expect(inflation?.label).toBe("Inflation on idle cash");
    expect(inflation!.cents).toBeGreaterThan(0);
    // Nominal results never show an inflation flow.
    const nominal = aggregateCashflow(run.result.years, birthYear, range);
    expect(ids(nominal.uses)).not.toContain("idle-cash-inflation");
  });
});

// Every YearResult field the conversion treats as money must be numeric; this guards
// against a future non-money numeric field being deflated by mistake.
it("documents the numeric non-money YearResult fields", () => {
  const year = runOf().result.years[0]! as YearResult;
  const numericKeys = new Set<string>();
  const walk = (value: unknown, key = "") => {
    if (typeof value === "number") numericKeys.add(key);
    else if (Array.isArray(value)) value.forEach((item) => walk(item, key));
    else if (value && typeof value === "object") Object.entries(value).forEach(([k, v]) => walk(v, k));
  };
  walk(year);
  const nonMoney = [...numericKeys].filter((key) => /^age$|Age$|[Rr]ate|[Ii]ndex|[Cc]ount/.test(key));
  expect(nonMoney.sort()).toEqual(["age", "marginalRate", "sourceIndex"]);
});
