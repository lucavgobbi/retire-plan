import type { YearResult } from "@retire-plan/engine";
import type { RunRecord, Workspace } from "./types";

/** Default annual inflation for today's dollars; matches the CPP/OAS tutorial assumption. */
export const DEFAULT_TODAYS_DOLLARS_INFLATION = 0.02;

/** Numeric fields in a year row that are not dollar amounts. */
const NON_MONEY_KEYS = new Set(["age", "marginalRate", "sourceIndex"]);

export interface DollarBasis {
  todaysDollars: boolean;
  inflationRate: number;
}

export function dollarBasisOf(workspace: Workspace): DollarBasis {
  return {
    todaysDollars: workspace.projectionTodaysDollars === true,
    inflationRate: workspace.projectionInflationRate ?? DEFAULT_TODAYS_DOLLARS_INFLATION,
  };
}

function scaleMoney<T>(value: T, factor: number): T {
  if (typeof value === "number") return (value * factor) as T;
  if (Array.isArray(value)) return value.map((item) => scaleMoney(item, factor)) as T;
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        NON_MONEY_KEYS.has(key) || typeof item === "string" ? item : scaleMoney(item, factor),
      ]),
    ) as T;
  }
  return value;
}

/**
 * Converts a run's nominal results to today's dollars: each amount is divided by
 * (1 + inflation) for every year after the run's first projection year, so the
 * first year is unchanged. Ages, rates, counts and success flags are untouched.
 * Lifetime totals from the tax-strategy planner are sums across years and cannot
 * be re-based per year, so they stay nominal (the view labels them).
 */
export function toTodaysDollars(run: RunRecord, inflationRate: number): RunRecord {
  const years = run.result.years;
  const firstAge = years[0]?.age;
  if (firstAge === undefined || inflationRate === 0) return run;
  const factorAt = (age: number) => (1 + inflationRate) ** -(age - firstAge);
  const lastFactor = factorAt(years[years.length - 1]!.age);
  const { withdrawalPlan, summary } = run.result;
  const analysis = run.analysis;
  const scaleYear = (year: YearResult, index: number) => {
    const scaled = scaleMoney(year, factorAt(year.age));
    const previous = years[index - 1];
    // Opening idle cash is last year's closing balance, valued at last year's
    // prices, so carried balances still match between years. The gap to this
    // year's prices is the real value idle cash lost to inflation; the cashflow
    // diagram shows it as its own flow.
    if (scaled.cashflow && year.cashflow && previous) {
      scaled.cashflow = {
        ...scaled.cashflow,
        openingIdleCash: year.cashflow.openingIdleCash * factorAt(previous.age),
      };
    }
    return scaled;
  };
  return {
    ...run,
    result: {
      ...run.result,
      years: years.map(scaleYear),
      summary: { ...summary, finalNetWorth: summary.finalNetWorth * lastFactor },
      ...(withdrawalPlan && {
        withdrawalPlan: {
          ...withdrawalPlan,
          plannedWithdrawals: withdrawalPlan.plannedWithdrawals.map((item) => ({
            ...item,
            netRrspDraw: item.netRrspDraw * factorAt(item.age),
          })),
          comparison: {
            ...withdrawalPlan.comparison,
            manualFinalNetWorth: withdrawalPlan.comparison.manualFinalNetWorth * lastFactor,
            optimizedFinalNetWorth: withdrawalPlan.comparison.optimizedFinalNetWorth * lastFactor,
          },
        },
      }),
    },
    ...(analysis && {
      analysis: {
        ...analysis,
        percentileNetWorth: scaleMoney(analysis.percentileNetWorth, lastFactor),
        ...(analysis.mode === "montecarlo" &&
          analysis.annualStats && {
            annualStats: analysis.annualStats.map((stat) => ({
              ...stat,
              netWorth: scaleMoney(stat.netWorth, factorAt(stat.age)),
            })),
          }),
      },
    }),
  };
}

/** Applies the workspace's dollar basis to a run; nominal runs pass through unchanged. */
export function displayRun(run: RunRecord, basis: DollarBasis): RunRecord {
  return basis.todaysDollars ? toTodaysDollars(run, basis.inflationRate) : run;
}
