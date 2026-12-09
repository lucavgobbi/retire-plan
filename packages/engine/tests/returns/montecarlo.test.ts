import { describe, expect, it } from "vitest";
import type { TaxYearTables } from "../../src/tax/tables";
import { generateMonteCarloRun, runMonteCarlo, type SimulateFn } from "../../src/returns/montecarlo";
import { seededRandom } from "../../src/returns/seededRandom";
import { MAX_END_AGE, type ReturnSeries, type Scenario, type SimulationResult } from "../../src/types";
import { makePlan } from "../fixtures";

const assumptions: Scenario["returnAssumptions"] = { equity: 0.06, bond: 0.03, cash: 0.02 };
const stdDev = { equity: 0.05, bond: 0.03, cash: 0.01 };

// simulate() is Task 12; its absence must not block testing the MC aggregation logic.
// runMonteCarlo accepts any SimulateFn, so a canned stub verifies aggregation without
// the real stepper. (The default simulate wiring lands with Task 12.)

const stubTables = (): TaxYearTables => ({}) as unknown as TaxYearTables;

describe("generateMonteCarloRun", () => {
  it("the same seed reproduces an identical run", () => {
    const a = generateMonteCarloRun(seededRandom(99), assumptions, stdDev, 60, 65);
    const b = generateMonteCarloRun(seededRandom(99), assumptions, stdDev, 60, 65);
    expect(b.years).toEqual(a.years);
  });

  it("emits one year per age from startAge to endAge inclusive", () => {
    const s = generateMonteCarloRun(seededRandom(1), assumptions, stdDev, 60, 65);
    expect(s.years.map((y) => y.age)).toEqual([60, 61, 62, 63, 64, 65]);
  });

  it("deviates from the assumptions (not a constant series)", () => {
    const s = generateMonteCarloRun(seededRandom(5), assumptions, stdDev, 60, 90);
    const equities = new Set(s.years.map((y) => y.equity));
    expect(equities.size).toBeGreaterThan(1);
  });

  it("treats standard deviations as absolute returns and never permits losses below -100%", () => {
    const stable = generateMonteCarloRun(seededRandom(5), assumptions, { equity: 0, bond: 0, cash: 0 }, 60, 60);
    expect(stable.years[0]).toMatchObject(assumptions);
    const volatile = generateMonteCarloRun(
      seededRandom(1),
      { equity: 0.01, bond: 0.01, cash: 0.01 },
      { equity: 1, bond: 1, cash: 1 },
      60,
      100,
    );
    for (const year of volatile.years) {
      expect(year.equity).toBeGreaterThanOrEqual(-1);
      expect(year.bond).toBeGreaterThanOrEqual(-1);
      expect(year.cash).toBeGreaterThanOrEqual(-1);
    }
  });

  it("across 200 seeded runs the mean equity recovers the assumption", () => {
    let total = 0;
    let count = 0;
    for (let seed = 0; seed < 200; seed++) {
      for (const y of generateMonteCarloRun(seededRandom(seed), assumptions, stdDev, 60, 90).years) {
        total += y.equity;
        count++;
      }
    }
    // stdErr of the 6,000-sample mean is ~0.00065; 0.005 tolerance is ~7 sigma.
    expect(total / count).toBeCloseTo(0.06, 2);
  });
});

describe("runMonteCarlo — aggregation over an injected (stub) simulate", () => {
  // The runner streams every run, then replays the median seed, so a stub must give the
  // same answer for the same seeded series. Identify a run by its (seed-determined) first draw.
  function runIndexer() {
    const seen = new Map<number, number>();
    return (s: ReturnSeries): number => {
      const key = s.years[0]!.equity;
      if (!seen.has(key)) seen.set(key, seen.size);
      return seen.get(key)!;
    };
  }

  function stubSimulate(outcomes: boolean[], failureAge = 80): { fn: SimulateFn; series: ReturnSeries[] } {
    const series: ReturnSeries[] = [];
    const indexOf = runIndexer();
    const fn: SimulateFn = (_plan, _scenario, s) => {
      series.push(s);
      const ok = outcomes[Math.min(indexOf(s), outcomes.length - 1)]!;
      return {
        years: [],
        summary: {
          success: ok,
          failureAge: ok ? undefined : failureAge,
          finalNetWorth: ok ? 500_000 : -20_000,
        },
      };
    };
    return { fn, series };
  }

  function mcScenario(runs: number, seed = 123): Scenario {
    return {
      id: "mc",
      name: "MC scenario",
      simMode: "montecarlo",
      retirementAge: 65,
      returnAssumptions: assumptions,
      withdrawalOrder: ["tfsa", "nonreg", "rrsp"],
      mcConfig: { runs, stdDev, seed },
    };
  }

  it("aggregates successRate, percentiles, and the first sampleFailureAge", () => {
    // 10 runs, 3 failures -> successRate 0.7; finals: 7 x 500k, 3 x -20k
    const { fn, series } = stubSimulate([true, false, true, false, true, false, true, true, true, true]);
    const out = runMonteCarlo(makePlan(), mcScenario(10), stubTables(), fn);
    expect(series).toHaveLength(11); // once per configured run, plus the median replay
    expect(out.successRate).toBeCloseTo(0.7, 10);
    // sorted finals: -20,000 x3 then 500,000 x7; nearest-rank idx floor(0.1 * 9) = 0
    expect(out.percentileNetWorth.p10).toBe(-20_000);
    expect(out.percentileNetWorth.p50).toBe(500_000);
    expect(out.percentileNetWorth.p90).toBe(500_000);
    expect(out.sampleFailureAge).toBe(80);
    expect(out.representativeRun).toBe(3); // exact middle order statistic; stable for ties
    expect(out.representativeResult.summary.finalNetWorth).toBe(500_000);
  });

  it("nearest-rank percentiles separate 1, 2 and 3 distinct terminal values", () => {
    const run = (finals: number[]) => {
      const indexOf = runIndexer();
      const fn: SimulateFn = (_plan, _scenario, s) => ({
        years: [],
        summary: { success: true, finalNetWorth: finals[indexOf(s)]! },
      });
      return runMonteCarlo(makePlan(), mcScenario(finals.length), stubTables(), fn);
    };
    expect(run([7]).percentileNetWorth).toEqual({ p10: 7, p50: 7, p90: 7 });
    const two = run([200, 100]);
    expect(two.percentileNetWorth).toEqual({ p10: 100, p50: 100, p90: 200 });
    expect(two.representativeRun).toBe(2);
    const three = run([300, 100, 200]);
    expect(three.percentileNetWorth).toEqual({ p10: 100, p50: 200, p90: 300 });
    expect(three.representativeRun).toBe(3);
  });

  it("an all-success portfolio yields successRate 1 and sampleFailureAge null", () => {
    const { fn } = stubSimulate([true], 77);
    const out = runMonteCarlo(makePlan(), mcScenario(4), stubTables(), fn);
    expect(out.successRate).toBe(1);
    expect(out.sampleFailureAge).toBeNull();
    for (const p of ["p10", "p50", "p90"] as const) {
      expect(out.percentileNetWorth[p]).toBe(500_000);
    }
  });

  it("each run receives a fresh seeded series (same ages, different draws)", () => {
    const captured: ReturnSeries[] = [];
    const fn: SimulateFn = (_plan, _scenario, s) => {
      captured.push(s);
      return { years: [], summary: { success: true, finalNetWorth: s.years.length * 1_000 } };
    };
    runMonteCarlo(makePlan(), mcScenario(3), stubTables(), fn);
    expect(captured).toHaveLength(4); // three runs plus the median replay
    expect(captured[0]!.years.map((y) => y.age)).toEqual(captured[1]!.years.map((y) => y.age));
    // Runs are seeded seed+runIndex, so distinct runs must differ in draw values.
    expect(captured[0]!.years[0]!.equity).not.toBe(captured[1]!.years[0]!.equity);
  });

  it("aggregates per-age wealth percentiles and cumulative shortfall risk from all actual paths", () => {
    const plan = makePlan();
    plan.profile.currentAge = 60;
    plan.profile.endAge = 62;
    const perRun = [
      { netWorth: [10, 8, 5], shortfall: [0, 0, 1] },
      { netWorth: [20, 15, 10], shortfall: [0, 2, 0] },
      { netWorth: [30, 25, 20], shortfall: [1, 0, 0] },
      { netWorth: [40, 35, 30], shortfall: [0, 0, 0] },
    ];
    const indexOf = runIndexer();
    const fn: SimulateFn = (_plan, _scenario, returns) => {
      const path = perRun[indexOf(returns)]!;
      return {
        years: returns.years.map(
          (row, index) =>
            ({
              age: row.age,
              netWorth: path.netWorth[index]!,
              shortfall: path.shortfall[index]!,
            }) as SimulationResult["years"][number],
        ),
        summary: { success: false, finalNetWorth: path.netWorth.at(-1)!, failureAge: 60 },
      };
    };
    const out = runMonteCarlo(plan, mcScenario(4), stubTables(), fn);
    expect(out.annualStats).toEqual([
      { age: 60, netWorth: { p10: 10, p50: 20, p90: 40 }, shortfallRate: 0.25, sampleCount: 4 },
      { age: 61, netWorth: { p10: 8, p50: 15, p90: 35 }, shortfallRate: 0.5, sampleCount: 4 },
      { age: 62, netWorth: { p10: 5, p50: 10, p90: 30 }, shortfallRate: 0.75, sampleCount: 4 },
    ]);
    expect(out.annualStats!.every((item) => item.shortfallRate >= 0 && item.shortfallRate <= 1)).toBe(true);
    expect(out.annualStats!.map((item) => item.shortfallRate)).toEqual([0.25, 0.5, 0.75]);
    expect(out.annualStats!.at(-1)?.netWorth).toEqual(out.percentileNetWorth);
  });

  it("reports observed sample counts when an injected simulator returns only some ages", () => {
    const plan = makePlan();
    plan.profile.currentAge = 60;
    plan.profile.endAge = 62;
    const indexOf = runIndexer();
    const fn: SimulateFn = (_plan, _scenario, returns) => {
      const thisCall = indexOf(returns);
      const years = returns.years.slice(0, thisCall === 0 ? 2 : 3).map(
        (row, index) =>
          ({
            age: row.age,
            netWorth: 1_000 * (thisCall + index + 1),
            shortfall: thisCall === 1 && index === 1 ? 1 : 0,
          }) as SimulationResult["years"][number],
      );
      return { years, summary: { success: true, finalNetWorth: years.at(-1)?.netWorth ?? 0 } };
    };
    const out = runMonteCarlo(plan, mcScenario(2), stubTables(), fn);
    expect(out.annualStats?.map(({ age, sampleCount }) => ({ age, sampleCount }))).toEqual([
      { age: 60, sampleCount: 2 },
      { age: 61, sampleCount: 2 },
      { age: 62, sampleCount: 1 },
    ]);
    expect(out.annualStats?.at(-1)?.shortfallRate).toBe(1);
  });

  it("rejects invalid run counts and deviations instead of returning empty statistics", () => {
    const { fn } = stubSimulate([true]);
    expect(() => runMonteCarlo(makePlan(), mcScenario(0), stubTables(), fn)).toThrow(/runs must be/);
    expect(() =>
      runMonteCarlo(
        makePlan(),
        { ...mcScenario(1), mcConfig: { ...mcScenario(1).mcConfig!, stdDev: { ...stdDev, equity: -0.1 } } },
        stubTables(),
        fn,
      ),
    ).toThrow(/stdDev/);
  });

  it("rejects an end age above MAX_END_AGE before generating any return series", () => {
    const plan = makePlan();
    plan.profile.endAge = MAX_END_AGE + 1;
    const { fn, series } = stubSimulate([true]);
    expect(() => runMonteCarlo(plan, mcScenario(3), stubTables(), fn)).toThrow(/endAge/);
    expect(series).toHaveLength(0);
  });

  it("accepts an end age of exactly MAX_END_AGE", () => {
    const plan = makePlan();
    plan.profile.endAge = MAX_END_AGE;
    const { fn, series } = stubSimulate([true]);
    runMonteCarlo(plan, mcScenario(1), stubTables(), fn);
    expect(series[0]!.years.at(-1)!.age).toBe(MAX_END_AGE);
  });
});
