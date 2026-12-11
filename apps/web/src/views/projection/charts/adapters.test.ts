import { describe, expect, it } from "vitest";
import type { YearResult } from "@retire-plan/engine";
import {
  netWorthSeries,
  netWorthBarSeries,
  incomeSpendSeries,
  taxStackSeries,
  drawdownSeries,
  incomeSourcesSeries,
  accountFlowsSeries,
  contributionRoomSeries,
  dropNonFinite,
  expenseBreakdownSeries,
  rrifWithdrawalSeries,
  runCapturesRrifMinimum,
  oasKeptSeries,
  ensembleStatPoints,
} from "./adapters";

const year = (age: number, partial: Partial<YearResult> = {}): YearResult => ({
  age,
  income: { employment: 0, cpp: 0, oas: 0, gis: 0, other: 0 },
  taxableIncome: 0,
  tax: { federal: 0, provincial: 0, surtax: 0, oasClawback: 0, total: 0, marginalRate: 0 },
  withdrawals: { tfsa: 0, rrsp: 0, nonreg: 0 },
  contributions: { tfsa: 0, rrsp: 0, nonreg: 0 },
  savings: { tfsa: 0, rrsp: 0, nonreg: 0, mortgage: 0 },
  expenses: 0,
  shortfall: 0,
  balances: { tfsa: 0, rrsp: 0, nonreg: 0, cash: 0, home: 0, debt: 0 },
  netWorth: 0,
  tfsaRoom: 0,
  rrspRoom: 0,
  events: [],
  warnings: [],
  ...partial,
});

describe("chart adapters", () => {
  it("netWorthBarSeries: owned stack minus debt equals the engine netWorth (no relabelling)", () => {
    const [p] = netWorthBarSeries([
      year(70, {
        balances: { tfsa: 100, rrsp: 200, nonreg: 50, cash: 75, home: 400, debt: 120, otherAssets: 45 },
        netWorth: 750, // engine arithmetic: 100+200+50+75+400+45−120
      }),
    ]);
    const owned = p!.tfsa + p!.rrsp + p!.nonreg + p!.cash + p!.home + p!.otherAssets;
    expect(owned).toBe(870); // gross owned total (includes home + other assets)
    expect(owned - p!.debt).toBe(p!.netWorth); // identical to the engine netWorth
  });

  it("netWorthBarSeries: optional otherAssets normalizes to 0 for legacy runs", () => {
    const [p] = netWorthBarSeries([year(71, { balances: { tfsa: 1, rrsp: 2, nonreg: 3, cash: 4, home: 5, debt: 0 } })]);
    expect(p!.otherAssets).toBe(0);
  });

  it("netWorthSeries: one point per year, x = age", () => {
    const points = netWorthSeries([year(45, { netWorth: 1_000 }), year(46, { netWorth: 1_200 })]);
    expect(points).toHaveLength(2);
    expect(points[0]).toEqual({ x: 45, y: 1_000 });
    expect(points[1]).toEqual({ x: 46, y: 1_200 });
  });

  it("dropNonFinite replaces non-finite values with null (charts never see NaN)", () => {
    const points = dropNonFinite([
      { x: 1, y: 5 },
      { x: 2, y: NaN },
      { x: 3, y: Infinity },
    ]);
    expect(points[1]?.y).toBeNull();
    expect(points[2]?.y).toBeNull();
    expect(points[0]?.y).toBe(5);
  });

  it("incomeSpendSeries carries income, expenses and shortfall bands", () => {
    const [p] = incomeSpendSeries([
      year(45, {
        income: { employment: 90_000, cpp: 0, oas: 0, gis: 0, other: 0 },
        expenses: 50_000,
        shortfall: 1_000,
      }),
    ]);
    expect(p).toEqual({ x: 45, income: 90_000, expenses: 50_000, shortfall: 1_000 });
  });

  it("taxStackSeries nets the Ontario premium against the reduction and LIFT so the stack equals total", () => {
    const [p] = taxStackSeries([
      year(66, {
        tax: {
          federal: 100,
          provincial: 50,
          surtax: 0,
          oasClawback: 0,
          ontarioHealthPremium: 300,
          ontarioTaxReduction: 100,
          ontarioLift: 500,
          total: -150,
          marginalRate: 0,
        },
      }),
    ]);
    expect(p!.ontarioNet).toBe(-300);
    expect(p!.federal + p!.provincial + p!.surtax + p!.oasClawback + p!.ontarioNet).toBe(-150);
  });

  it("taxStackSeries carries the four tax components plus the total", () => {
    const [p] = taxStackSeries([
      year(66, { tax: { federal: 3, provincial: 2, surtax: 1, oasClawback: 4, total: 10, marginalRate: 0 } }),
    ]);
    expect(p).toEqual({ x: 66, federal: 3, provincial: 2, surtax: 1, oasClawback: 4, ontarioNet: 0, total: 10 });
  });

  it("drawdownSeries carries the three account balances, cash and other assets", () => {
    const [withOther] = drawdownSeries([
      year(70, { balances: { tfsa: 1, rrsp: 2, nonreg: 3, cash: 4, home: 0, debt: 0, otherAssets: 9 } }),
    ]);
    expect(withOther).toEqual({ x: 70, tfsa: 1, rrsp: 2, nonreg: 3, cash: 4, otherAssets: 9 });
    // Legacy results without the optional field normalize to 0.
    const [legacy] = drawdownSeries([
      year(70, { balances: { tfsa: 1, rrsp: 2, nonreg: 3, cash: 4, home: 0, debt: 0 } }),
    ]);
    expect(legacy).toEqual({ x: 70, tfsa: 1, rrsp: 2, nonreg: 3, cash: 4, otherAssets: 0 });
  });

  it("drawdownSeries aggregates investment types; cash is pool + named accounts (chart shows categories, not per-named accounts)", () => {
    // A plan with two tfsa accounts and two named cash accounts: results carry
    // per-type aggregates plus the cashAccounts breakdown; the adapter maps
    // balances.cash (pool + Σnamed, counted once) to the single cash category.
    const [p] = drawdownSeries([
      year(70, {
        balances: { tfsa: 3000, rrsp: 0, nonreg: 500, cash: 1600, home: 0, debt: 0 },
        cashAccounts: [
          { id: "cash-1", name: "Chequing", balance: 1000 },
          { id: "cash-2", balance: 600 },
        ],
      }),
    ]);
    expect(p).toEqual({ x: 70, tfsa: 3000, rrsp: 0, nonreg: 500, cash: 1600, otherAssets: 0 });
    expect(p!.cash).toBe(1000 + 600); // named balances included once, no double count
  });

  it("incomeSourcesSeries keeps cash interest its own top-level source, never merged into income.other", () => {
    const [p] = incomeSourcesSeries([
      year(66, { income: { employment: 10, cpp: 20, oas: 30, gis: 5, other: 7 }, cashInterest: 3 }),
    ]);
    expect(p).toEqual({ x: 66, employment: 10, other: 7, cashInterest: 3, cpp: 20, oas: 30, gis: 5, taxRefund: 0 });
    // Legacy runs without the optional cashInterest field normalize to 0.
    const [legacy] = incomeSourcesSeries([year(67, { income: { employment: 1, cpp: 0, oas: 0, gis: 0, other: 2 } })]);
    expect(legacy!.cashInterest).toBe(0);
  });

  it("incomeSourcesSeries reports tax refunds as their own source", () => {
    const [p] = incomeSourcesSeries([
      year(50, { income: { employment: 10, cpp: 0, oas: 0, gis: 0, other: 0 }, taxRefund: 4 }),
    ]);
    expect(p!.taxRefund).toBe(4);
    expect(p!.other).toBe(0);
  });

  it("accountFlowsSeries carries contribution/withdrawal magnitudes per account; optional cash fields normalize to 0", () => {
    const [p] = accountFlowsSeries([
      year(70, {
        contributions: { tfsa: 7, rrsp: 5, nonreg: 3 },
        withdrawals: { tfsa: 11, rrsp: 13, nonreg: 17 },
      }),
    ]);
    expect(p!.contributions).toEqual({ tfsa: 7, rrsp: 5, nonreg: 3, cash: 0 });
    expect(p!.withdrawals).toEqual({ tfsa: 11, rrsp: 13, nonreg: 17, cash: 0 });
  });

  it("contributionRoomSeries passes the engine room values through untouched", () => {
    const [p] = contributionRoomSeries([year(71, { tfsaRoom: 7000, rrspRoom: 12345 })]);
    expect(p).toEqual({ x: 71, tfsaRoom: 7000, rrspRoom: 12345 });
  });
});

describe("expenseBreakdownSeries", () => {
  it("maps per-item amounts exactly, items in first-seen (plan) order with stable names", () => {
    const series = expenseBreakdownSeries([
      year(60, {
        expenseBreakdown: [
          { id: "e1", name: "Food", amount: 100 },
          { id: "e2", amount: 50 },
        ],
        expenses: 150,
      }),
      year(61, {
        expenseBreakdown: [
          { id: "e1", name: "Food", amount: 110 },
          { id: "e2", amount: 60 },
        ],
        expenses: 170,
      }),
    ]);
    expect(series).not.toBeNull();
    expect(series!.items).toEqual([
      { id: "e1", name: "Food" },
      { id: "e2", name: "e2" },
    ]); // unnamed → id as label
    expect(series!.points[0]!.amounts).toEqual([100, 50]);
    expect(series!.points[1]!.amounts).toEqual([110, 60]);
    expect(series!.points[0]!.total).toBe(150); // authoritative engine total
  });

  it("an item present only in later years contributes 0 before it starts (never fabricated)", () => {
    const series = expenseBreakdownSeries([
      year(60, { expenseBreakdown: [{ id: "e1", name: "Food", amount: 100 }], expenses: 100 }),
      year(61, {
        expenseBreakdown: [
          { id: "e1", name: "Food", amount: 100 },
          { id: "travel", name: "Travel", amount: 300 },
        ],
        expenses: 400,
      }),
    ]);
    expect(series!.points[0]!.amounts).toEqual([100, 0]);
    expect(series!.points[1]!.amounts).toEqual([100, 300]);
  });

  it("returns null when ANY year lacks the breakdown (legacy runs) — no fake split", () => {
    expect(expenseBreakdownSeries([])).toBeNull();
    expect(
      expenseBreakdownSeries([
        year(60, { expenseBreakdown: [{ id: "a", amount: 1 }], expenses: 1 }),
        year(61, {}), // legacy year without per-item capture
      ]),
    ).toBeNull();
  });

  it("a recorded-but-EMPTY breakdown is a real empty series (fresh run, no expenses) — never a legacy null", () => {
    const series = expenseBreakdownSeries([
      year(60, { expenseBreakdown: [], expenses: 0 }),
      year(61, { expenseBreakdown: [], expenses: 0 }),
    ]);
    expect(series).not.toBeNull();
    expect(series!.items).toEqual([]);
    expect(series!.points).toEqual([
      { x: 60, total: 0, amounts: [] },
      { x: 61, total: 0, amounts: [] },
    ]);
  });
});

describe("rrifWithdrawalSeries", () => {
  it("minimum from the field (null before RRIF minimums begin), actual from withdrawals.rrsp, planned defaults 0", () => {
    const points = rrifWithdrawalSeries([
      year(60, { withdrawals: { tfsa: 0, rrsp: 1200, nonreg: 0 } }),
      year(72, { withdrawals: { tfsa: 0, rrsp: 2500, nonreg: 0 }, rrifMinimumWithdrawal: 2000, plannedRrspDraw: 500 }),
    ]);
    expect(points[0]).toEqual({ x: 60, minimum: null, actual: 1200, planned: 0 });
    expect(points[1]).toEqual({ x: 72, minimum: 2000, actual: 2500, planned: 500 });
  });

  it("runCapturesRrifMinimum: false for legacy runs lacking the field, true when any year has it", () => {
    expect(runCapturesRrifMinimum([year(60, {}), year(61, {})])).toBe(false);
    expect(runCapturesRrifMinimum([year(60, {}), year(72, { rrifMinimumWithdrawal: 2000 })])).toBe(true);
  });

  it("an EXPLICIT 0 minimum is captured fresh data (pre-71 / no-RRSP run), not a legacy gap", () => {
    // Fresh run, RRIF minimums not yet active: the engine records 0 to identify fresh data.
    expect(
      rrifWithdrawalSeries([year(60, { rrifMinimumWithdrawal: 0, withdrawals: { tfsa: 0, rrsp: 0, nonreg: 0 } })])[0]!
        .minimum,
    ).toBe(0);
    expect(
      runCapturesRrifMinimum([year(60, { rrifMinimumWithdrawal: 0 }), year(61, { rrifMinimumWithdrawal: 0 })]),
    ).toBe(true);
    // Genuine legacy capture: the field is missing entirely.
    expect(runCapturesRrifMinimum([year(60, {}), year(61, {})])).toBe(false);
  });
});

describe("oasKeptSeries", () => {
  it("kept + clawback = gross exactly (the engine caps the clawback at the OAS received)", () => {
    const [p] = oasKeptSeries([
      year(70, {
        income: { employment: 0, cpp: 0, oas: 750, gis: 0, other: 0 },
        tax: { federal: 0, provincial: 0, surtax: 0, oasClawback: 212.4, total: 0, marginalRate: 0 },
      }),
    ]);
    expect(p!.gross).toBe(750);
    expect(p!.clawback).toBe(212.4);
    expect(p!.kept).toBeCloseTo(537.6);
    expect(p!.kept + p!.clawback).toBe(p!.gross); // mapping identity
  });

  it("zero clawback keeps the full OAS; GIS is never part of this series", () => {
    const [p] = oasKeptSeries([year(66, { income: { employment: 0, cpp: 0, oas: 730, gis: 500, other: 0 } })]);
    expect(p!.kept).toBe(730);
    expect(p!.clawback).toBe(0);
  });
});

describe("ensembleStatPoints", () => {
  const stats = [
    { age: 65, netWorth: { p10: 100, p50: 200, p90: 300 }, shortfallRate: 0, sampleCount: 500 },
    { age: 66, netWorth: { p10: 90, p50: 180, p90: 280 }, shortfallRate: 0.12, sampleCount: 500 },
  ];

  it("maps the analysis annualStats through with values untouched", () => {
    const points = ensembleStatPoints({ mode: "montecarlo", annualStats: stats });
    expect(points).toEqual([
      { age: 65, netWorth: { p10: 100, p50: 200, p90: 300 }, shortfallRate: 0, sampleCount: 500 },
      { age: 66, netWorth: { p10: 90, p50: 180, p90: 280 }, shortfallRate: 0.12, sampleCount: 500 },
    ]);
  });

  it("returns null without annual stats (legacy MC runs) or for non-MC analyses — no synthetic fan", () => {
    expect(ensembleStatPoints(undefined)).toBeNull();
    expect(ensembleStatPoints({ mode: "montecarlo" })).toBeNull(); // legacy MC analysis
    expect(ensembleStatPoints({ mode: "historical" })).toBeNull(); // deterministic/historical never show MC charts
    expect(ensembleStatPoints({ mode: "montecarlo", annualStats: [] })).toBeNull();
  });
});
