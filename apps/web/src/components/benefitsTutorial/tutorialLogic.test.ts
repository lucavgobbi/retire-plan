import { cppOasData, estimateCpp, estimateOas, ympeFor } from "@retire-plan/engine";
import { describe, expect, it } from "vitest";
import { createDefaultPlan } from "../../domain/defaults";
import {
  applyPreview,
  benefitTargets,
  breakEven,
  buildQuickHistory,
  childRearingEffect,
  defaultTarget,
  draftHistory,
  draftToCppInput,
  draftToOasInput,
  draftToSaved,
  estimateAll,
  futureEarningsInMode,
  initialDraft,
  parseContributionPaste,
  quickMaximumRatio,
  recoveryTaxWarning,
  stepValidity,
  streamValues,
  type TutorialContext,
} from "./tutorialLogic";

function context(): TutorialContext {
  return { plan: createDefaultPlan(), currentYear: 2026, inflation: 0.025, data: cppOasData };
}

describe("parsing CPP contribution history", () => {
  it("reads messy statement and CSV rows with headers, currency, and extra columns", () => {
    const result = parseContributionPaste(
      '  "Year","Pensionable earnings",Contributions\r\n\r\n  2026\t $74,600.00\t$4,230.45 \r\n' +
        '2024,"$68,000.25",4000\n2025     $71,300  extra info\n2023;$-100.75;correction\n',
      { birthYear: 1981, currentYear: 2026 },
    );
    expect(result).toEqual({
      rows: [
        { year: 2023, pensionableEarnings: -100.75 },
        { year: 2024, pensionableEarnings: 68_000.25 },
        { year: 2025, pensionableEarnings: 71_300 },
        { year: 2026, pensionableEarnings: 74_600 },
      ],
      issues: [],
    });
  });

  it("keeps the first usable row per year and reports invalid rows with their original line numbers", () => {
    const result = parseContributionPaste("1998\t10\n\n  2022 bad \n2022 22\n2022 33\n2027 44\n2021 12abc", {
      birthYear: 1981,
      currentYear: 2026,
    });
    expect(result.rows).toEqual([{ year: 2022, pensionableEarnings: 22 }]);
    expect(result.issues).toEqual([
      { line: 1, text: "1998\t10", reason: expect.stringContaining("1999 and 2026") },
      { line: 3, text: "  2022 bad ", reason: expect.stringMatching(/pensionable earnings/i) },
      { line: 5, text: "2022 33", reason: expect.stringMatching(/more than once/i) },
      { line: 6, text: "2027 44", reason: expect.stringContaining("1999 and 2026") },
      { line: 7, text: "2021 12abc", reason: expect.stringMatching(/pensionable earnings/i) },
    ]);
  });

  it("allows the first CPP calendar year and rejects earlier years even when the worker was already 18", () => {
    const result = parseContributionPaste("1965 1000\n1966 2000", { birthYear: 1940, currentYear: 2026 });
    expect(result.rows).toEqual([{ year: 1966, pensionableEarnings: 2000 }]);
    expect(result.issues).toHaveLength(1);
  });

  it("validates the complete earnings cell without truncating grouped numbers or comma decimals", () => {
    const result = parseContributionPaste(
      [
        "2026\t$74 600.50\t$4,000",
        '2025,"$74,600.50",4000',
        "2024   74 600   Name",
        "2023;74,600;4000",
        "2022\t74,60\t4000",
        '2021,"57400,50",4000',
        "2020 57400,50",
        "2019 74,60   text",
        "2018 74\u202f600",
      ].join("\n"),
      { birthYear: 1981, currentYear: 2026 },
    );
    expect(result.rows).toEqual([
      { year: 2018, pensionableEarnings: 74_600 },
      { year: 2023, pensionableEarnings: 74_600 },
      { year: 2024, pensionableEarnings: 74_600 },
      { year: 2025, pensionableEarnings: 74_600.5 },
      { year: 2026, pensionableEarnings: 74_600.5 },
    ]);
    expect(result.issues.map(({ line }) => line)).toEqual([5, 6, 7, 8]);
  });
});

describe("building and restoring the tutorial draft", () => {
  it("uses the last paid employment year and current salary to prefill a fresh plan", () => {
    const ctx = { ...context(), retirementAge: 63 };
    ctx.plan.incomes = [
      {
        id: "job-1",
        kind: "employment",
        annualAmount: 60_000,
        startAge: 44,
        raiseRate: 0.05,
        endAtRetirement: true,
        bonusRate: 0.1,
      },
      { id: "job-2", kind: "employment", annualAmount: 30_000, startAge: 45, raiseRate: 0, endAge: 64 },
      { id: "old-job", kind: "employment", annualAmount: 70_000, startAge: 35, raiseRate: 0, endAge: 44 },
      { id: "other", kind: "other", annualAmount: 50_000, startAge: 45, raiseRate: 0 },
    ];
    const draft = initialDraft(ctx);
    expect(draft).toEqual({
      historyMode: "paste",
      pasteText: "",
      history: [],
      noPastContributions: false,
      quick: { startAge: 18, ratioOfYmpe: expect.closeTo(99_300 / 74_600, 12) },
      futureEarnings: { untilAge: 65, ratioOfYmpe: expect.closeTo(99_300 / 74_600, 12) },
      wageGrowth: ctx.inflation + 0.01,
      childRearing: [],
      cppStartAge: 65,
      oas: { residenceYearsAt65: 47, livingInCanada: true, startAge: 65 },
    });
    ctx.plan.incomes = ctx.plan.incomes.slice(0, 1);
    expect(initialDraft(ctx).futureEarnings.untilAge).toBe(63);
  });

  it("defaults to zero earnings when no job is active", () => {
    const draft = initialDraft(context());
    expect(draft.futureEarnings).toEqual({ untilAge: 65, ratioOfYmpe: 0 });
  });

  it("re-indexes saved annual earnings, restores draft data, and retains both links on save", () => {
    const ctx = context();
    ctx.plan.benefitEstimates = {
      cpp: {
        incomeId: "cpp-1",
        historyEntryMode: "quick",
        quick: { startAge: 23, ratioOfYmpe: 0.7 },
        annualAsOfYear: 2022,
        input: {
          birthYear: 1981,
          history: [{ year: 2015, pensionableEarnings: 30_000 }],
          startAge: 66,
          wageGrowth: 0.03,
          childRearing: [{ childBirthYear: 2012 }],
          futureEarnings: { untilAge: 59, annual: 30_000 },
        },
      },
      oas: {
        incomeId: "oas-1",
        input: { birthYear: 1981, startAge: 69, cpi: 0.02, residenceYearsAt65: 29, livingInCanada: false },
      },
    };
    const draft = initialDraft(ctx);
    expect(draft).toMatchObject({
      pasteText: "",
      historyMode: "quick",
      history: [{ year: 2015, pensionableEarnings: 30_000 }],
      quick: { startAge: 23, ratioOfYmpe: 0.7 },
      cppStartAge: 66,
      wageGrowth: 0.03,
      childRearing: [{ childBirthYear: 2012, primaryCaregiver: true }],
      futureEarnings: { untilAge: 59, annual: 30_000 * 1.03 ** 4 },
      oas: { startAge: 69, residenceYearsAt65: 29, livingInCanada: false },
    });
    expect(draft.history).not.toBe(ctx.plan.benefitEstimates.cpp!.input.history);
    expect(draftToCppInput(draft, ctx).history[0]?.year).toBe(2004);
    expect(draftToOasInput(draft, ctx)).toMatchObject({ cpi: 0.025, birthYear: 1981 });
    expect(draftToSaved({ ...draft, pasteText: "raw text" }, ctx)).toEqual({
      cpp: {
        input: draftToCppInput(draft, ctx),
        incomeId: "cpp-1",
        historyEntryMode: "quick",
        quick: draft.quick,
        annualAsOfYear: 2026,
      },
      oas: { input: draftToOasInput(draft, ctx), incomeId: "oas-1" },
    });
    ctx.plan.benefitEstimates.cpp!.annualAsOfYear = undefined;
    expect(initialDraft(ctx).futureEarnings).toEqual({ untilAge: 59, annual: 30_000 });
  });

  it("defaults earlier saved history to table mode and normalizes an undefined alternate earnings field", () => {
    const ctx = context();
    const futureEarnings = { untilAge: 65, ratioOfYmpe: 0.8, annual: undefined };
    ctx.plan.benefitEstimates = { cpp: { input: { ...draftToCppInput(initialDraft(ctx), ctx), futureEarnings } } };
    const draft = initialDraft(ctx);
    expect(draft.historyMode).toBe("table");
    expect(draft.futureEarnings).toStrictEqual({ untilAge: 65, ratioOfYmpe: 0.8 });
    expect(draftToSaved(draft, ctx).cpp).not.toHaveProperty("annualAsOfYear");
  });

  it("caps a derived stop age at 71 and preserves a saved 99.5% quick ratio and fractional OAS years", () => {
    const ctx = context();
    ctx.plan.incomes = [
      { id: "job", kind: "employment", annualAmount: 60_000, startAge: 40, raiseRate: 0, endAge: 74 },
    ];
    const draft = initialDraft(ctx);
    expect(draft.futureEarnings.untilAge).toBe(71);
    ctx.plan.benefitEstimates = draftToSaved(
      {
        ...draft,
        historyMode: "quick",
        quick: { startAge: 18, ratioOfYmpe: 0.995 },
        oas: { ...draft.oas, residenceYearsAt65: 19.5 },
      },
      ctx,
    );
    const reopened = initialDraft(ctx);
    expect(reopened).toMatchObject({
      futureEarnings: { untilAge: 71 },
      quick: { ratioOfYmpe: 0.995 },
      oas: { residenceYearsAt65: 19.5 },
    });
    expect(stepValidity(reopened, "review", ctx)).toEqual([]);
  });

  it("preserves an above-YMPE ratio through a round trip using projected current-year YMPE", () => {
    const ctx = { ...context(), currentYear: 2028 };
    const draft = { ...initialDraft(ctx), futureEarnings: { untilAge: 65, ratioOfYmpe: 1.273 } };
    const annual = futureEarningsInMode(draft, "annual", ctx);
    expect(annual).toEqual({ untilAge: 65, annual: 1.273 * ympeFor(ctx.currentYear, ctx.data, draft.wageGrowth) });
    expect(futureEarningsInMode({ ...draft, futureEarnings: annual }, "ratio", ctx)).toEqual({
      untilAge: 65,
      ratioOfYmpe: expect.closeTo(1.273, 12),
    });
    const current = context();
    expect(quickMaximumRatio(current)).toBe(current.data.yampe[2026]! / current.data.ympe[2026]!);
  });

  it("generates completed quick-history years from CPP's eligible start and preserves above-YMPE earnings", () => {
    expect(buildQuickHistory(1940, { startAge: 16, ratioOfYmpe: 0.5 }, 1968, cppOasData)).toEqual([
      { year: 1966, pensionableEarnings: cppOasData.ympe[1966]! * 0.5 },
      { year: 1967, pensionableEarnings: cppOasData.ympe[1967]! * 0.5 },
    ]);
    expect(buildQuickHistory(2005, { startAge: 20, ratioOfYmpe: 1.14 }, 2026, cppOasData)).toEqual([
      { year: 2025, pensionableEarnings: cppOasData.ympe[2025]! * 1.14 },
    ]);
    expect(buildQuickHistory(2005, { startAge: 23, ratioOfYmpe: 1 }, 2026, cppOasData)).toEqual([]);

    const ctx = context();
    const draft = { ...initialDraft(ctx), history: [{ year: 2024, pensionableEarnings: 20_000 }] };
    for (const historyMode of ["paste", "table"] as const) {
      expect(draftHistory({ ...draft, historyMode }, 1981, 2026, ctx.data)).toEqual(draft.history);
    }
  });
});

describe("estimating and applying tutorial amounts", () => {
  it("previews end-age removal and whether ineligible OAS is zeroed or skipped", () => {
    const ctx = context();
    ctx.plan.incomes = [
      { id: "short-cpp", kind: "cpp", annualAmount: 1, startAge: 65, endAge: 66, raiseRate: 0 },
      { id: "current-oas", kind: "oas", annualAmount: 1, startAge: 65, raiseRate: 0 },
      { id: "ambiguous", kind: "cpp", annualAmount: 1, startAge: 65, raiseRate: 0 },
      { id: "ambiguous", kind: "other", annualAmount: 1, startAge: 65, raiseRate: 0 },
    ];
    const original = initialDraft(ctx);
    const draft = { ...original, cppStartAge: 67, oas: { ...original.oas, residenceYearsAt65: 0 } };
    const results = estimateAll(draft, ctx);
    const cpp = defaultTarget(ctx.plan, "cpp");
    const oas = defaultTarget(ctx.plan, "oas");
    expect(benefitTargets(ctx.plan, "cpp").unlinkedSameKind.map(({ id }) => id)).toEqual(["short-cpp"]);
    expect(applyPreview(ctx.plan, draft, results, { cpp, oas })).toEqual({
      cpp: { action: "update", income: ctx.plan.incomes[0], endAgeCleared: true },
      oas: { action: "zero", income: ctx.plan.incomes[1], endAgeCleared: false },
    });
    expect(applyPreview(ctx.plan, draft, results, { cpp, oas: { mode: "new" } }).oas.action).toBe("none");
  });

  it("passes the tutorial year and inflation to both estimators and retains nominal start amounts", () => {
    const ctx = { ...context(), currentYear: 2028, inflation: 0.04 };
    const draft = { ...initialDraft(ctx), futureEarnings: { untilAge: 65, ratioOfYmpe: 1 } };
    const { cpp, oas, cppByAge, errors } = estimateAll(draft, ctx);
    const options = { currentYear: ctx.currentYear, cpi: ctx.inflation };
    expect(errors).toEqual([]);
    expect(cpp).toEqual(estimateCpp(draftToCppInput(draft, ctx), ctx.data, options));
    expect(oas).toEqual(estimateOas(draftToOasInput(draft, ctx), ctx.data, options));
    expect(cppByAge).toHaveLength(11);
    expect(cppByAge[5]).toEqual(cpp);
    expect(cpp!.monthlyAtStart).toBeGreaterThan(cpp!.monthlyTodayDollars);
    expect(streamValues(cpp!, draft.cppStartAge, ctx.inflation)).toEqual({
      startAge: 65,
      annualAmount: cpp!.annualAtStart,
      raiseRate: 0.04,
    });
    expect(streamValues(oas!, draft.oas.startAge, ctx.inflation).annualAmount).toBe(oas!.annualAtStart);
  });

  it("reports engine failures while keeping results from calls that succeeded", () => {
    const ctx = context();
    const draft = initialDraft(ctx);
    const badAge = estimateAll({ ...draft, cppStartAge: 59 }, ctx);
    expect(badAge).toMatchObject({
      cpp: null,
      oas: { eligible: true },
      errors: [expect.stringContaining("CPP start age")],
    });
    expect(badAge.cppByAge).toHaveLength(11);

    const badInputs = estimateAll({ ...draft, wageGrowth: NaN, oas: { ...draft.oas, startAge: 64 } }, ctx);
    expect(badInputs).toEqual({
      cpp: null,
      cppByAge: [],
      oas: null,
      errors: [expect.stringContaining("wage growth"), expect.stringContaining("OAS start age")],
    });
  });

  it("uses active plan income plus OAS and caps recovery at the gross OAS amount", () => {
    const ctx = context();
    ctx.plan.profile.birthYear = 1961;
    const pension = { id: "pension", kind: "other", startAge: 65, annualAmount: 95_000, raiseRate: 0 } as const;
    ctx.plan.incomes = [
      { id: "job", kind: "employment", startAge: 60, endAtRetirement: true, annualAmount: 90_000, raiseRate: 0 },
      pension,
      { id: "existing-oas", kind: "oas", startAge: 65, annualAmount: 9_000, raiseRate: 0 },
    ];
    expect(recoveryTaxWarning(ctx, 9_000, { oasStartAge: 65 })).toEqual({
      applies: true,
      message: expect.stringContaining("$1,301.55"),
    });
    ctx.plan.incomes = [{ ...pension, annualAmount: 150_000 }];
    expect(recoveryTaxWarning(ctx, 9_000, { oasStartAge: 65 })).toEqual({
      applies: true,
      message: expect.stringContaining("$9,000.00"),
    });
    ctx.plan.incomes = [{ ...pension, annualAmount: 86_323 }];
    expect(recoveryTaxWarning(ctx, 9_000, { oasStartAge: 65 })?.applies).toBe(false);
    ctx.plan.incomes = [{ ...pension, annualAmount: 90_000 }];
    expect(recoveryTaxWarning(ctx, 9_000, { oasStartAge: 70 })?.applies).toBe(false);
    expect(recoveryTaxWarning(ctx, 0, { oasStartAge: 65 })).toBeNull();
  });

  it("combines indexed draft CPP and employment bonus, excluding the CPP stream selected for replacement", () => {
    const ctx = context();
    ctx.plan.profile.birthYear = 1961;
    ctx.plan.incomes = [
      { id: "job", kind: "employment", startAge: 60, annualAmount: 75_000, bonusRate: 0.1, raiseRate: 0 },
      { id: "manual-cpp", kind: "cpp", startAge: 65, annualAmount: 30_000, raiseRate: 0 },
    ];
    const cppTarget = { mode: "existing", incomeId: "manual-cpp" } as const;
    const warning = recoveryTaxWarning(ctx, 9_000, {
      oasStartAge: 65,
      cppTarget,
      cpp: { startAge: 64, annualAtStart: 4_000 },
    });
    expect(warning?.applies).toBe(true);
    expect(warning?.message).toContain("$41.55");
    expect(warning?.message).toContain("excludes withdrawals and investment income");
    expect(
      recoveryTaxWarning(ctx, 9_000, { oasStartAge: 65, cppTarget, cpp: { startAge: 66, annualAtStart: 4_000 } })
        ?.applies,
    ).toBe(false);
  });
});

describe("tutorial step validation", () => {
  it("requires usable past earnings rows or an explicit acknowledgment of empty history", () => {
    const ctx = context();
    const draft = initialDraft(ctx);
    expect(stepValidity(draft, "review", ctx)).toHaveLength(1);
    expect(stepValidity({ ...draft, pasteText: "bad entry" }, "history", ctx)).toHaveLength(1);
    expect(stepValidity({ ...draft, historyMode: "table" }, "history", ctx)).toHaveLength(1);
    const quick = { ...draft, historyMode: "quick" as const, quick: { startAge: 46, ratioOfYmpe: 1 } };
    expect(stepValidity(quick, "history", ctx)).toHaveLength(1);
    const empty = { ...quick, noPastContributions: true };
    expect(stepValidity(empty, "review", ctx)).toEqual([]);
    ctx.plan.benefitEstimates = draftToSaved(empty, ctx);
    expect(initialDraft(ctx).noPastContributions).toBe(true);
    const row = { year: 2024, pensionableEarnings: -10 };
    expect(stepValidity({ ...draft, pasteText: "bad entry", history: [row] }, "history", ctx)).toEqual([]);
    expect(stepValidity({ ...draft, historyMode: "table", history: [row, row] }, "history", ctx)).toEqual([
      expect.stringContaining("more than once"),
    ]);
  });

  it("flags invalid inputs on each affected step, then aggregates them for review", () => {
    const ctx = context();
    const draft = {
      ...initialDraft(ctx),
      historyMode: "quick" as const,
      quick: { startAge: 17.5, ratioOfYmpe: -1 },
      futureEarnings: { untilAge: 17, annual: -1 },
      wageGrowth: Infinity,
      childRearing: [{ childBirthYear: 2010.5, primaryCaregiver: true }],
      cppStartAge: 71,
      oas: { startAge: 64, residenceYearsAt65: 48, livingInCanada: true },
    };
    expect(stepValidity(draft, "intro", ctx)).toEqual([]);
    expect(stepValidity(draft, "history", ctx)).toHaveLength(2);
    expect(stepValidity(draft, "future", ctx)).toHaveLength(3);
    expect(stepValidity(draft, "adjustments", ctx)).toHaveLength(1);
    expect(stepValidity(draft, "cppStart", ctx)).toHaveLength(1);
    expect(stepValidity(draft, "oas", ctx)).toHaveLength(2);
    expect(stepValidity(draft, "review", ctx)).toHaveLength(9);
  });
});

describe("child-rearing adjustments", () => {
  it("passes and saves only checked children and restores each as checked", () => {
    const ctx = context();
    const draft = initialDraft(ctx);
    draft.childRearing = [
      { childBirthYear: 2012, primaryCaregiver: true },
      { childBirthYear: 2012, primaryCaregiver: true },
      { childBirthYear: 2015, primaryCaregiver: false },
    ];
    const expected = [{ childBirthYear: 2012 }, { childBirthYear: 2012 }];
    expect(draftToCppInput(draft, ctx).childRearing).toStrictEqual(expected);
    ctx.plan.benefitEstimates = draftToSaved(draft, ctx);
    expect(ctx.plan.benefitEstimates.cpp?.input.childRearing).toStrictEqual(expected);
    expect(initialDraft(ctx).childRearing).toEqual(draft.childRearing.slice(0, 2));
  });

  it("validates every listed birth year and caps the row count, allowing twins and boundary years", () => {
    const ctx = context();
    const earliest = ctx.plan.profile.birthYear + 12;
    const child = (childBirthYear: number) => ({ childBirthYear, primaryCaregiver: false });
    const draft = initialDraft(ctx);
    draft.childRearing = [child(earliest), child(earliest), child(ctx.currentYear)];
    expect(stepValidity(draft, "adjustments", ctx)).toEqual([]);
    for (const year of [earliest - 1, ctx.currentYear + 1, 2010.5, NaN]) {
      expect(stepValidity({ ...draft, childRearing: [child(year)] }, "adjustments", ctx)).toEqual([
        expect.stringContaining(`${earliest} to ${ctx.currentYear}`),
      ]);
    }
    draft.childRearing = Array.from({ length: 20 }, () => child(earliest));
    expect(stepValidity(draft, "adjustments", ctx)).toEqual([]);
    draft.childRearing.push(child(earliest));
    expect(stepValidity(draft, "adjustments", ctx)).toEqual(["Enter up to 20 child birth years."]);
  });

  it("compares today's dollars at the selected start age and counts base exclusions", () => {
    const ctx = context();
    const draft = {
      ...initialDraft(ctx),
      cppStartAge: 63,
      history: [
        { year: 2010, pensionableEarnings: 40_000 },
        { year: 2025, pensionableEarnings: 40_000 },
      ],
      childRearing: [{ childBirthYear: 2012, primaryCaregiver: true }],
    };
    const options = { currentYear: ctx.currentYear, cpi: ctx.inflation };
    const input = draftToCppInput(draft, ctx);
    const withChildren = estimateCpp(input, ctx.data, options);
    const withoutChildren = estimateCpp({ ...input, childRearing: [] }, ctx.data, options);
    expect(childRearingEffect(draft, ctx)).toEqual({
      monthlyWith: withChildren.monthlyTodayDollars,
      monthlyWithout: withoutChildren.monthlyTodayDollars,
      monthsDropped: 84,
    });
    expect(withChildren.monthlyTodayDollars).toBeGreaterThan(withoutChildren.monthlyTodayDollars);

    draft.childRearing[0]!.primaryCaregiver = false;
    expect(childRearingEffect(draft, ctx)).toEqual({
      monthlyWith: withoutChildren.monthlyTodayDollars,
      monthlyWithout: withoutChildren.monthlyTodayDollars,
      monthsDropped: 0,
    });
    expect(childRearingEffect({ ...draft, cppStartAge: 71 }, ctx)).toBeNull();
    draft.childRearing[0]!.childBirthYear = ctx.currentYear + 1;
    expect(childRearingEffect(draft, ctx)).toBeNull();
  });
});

describe("CPP age comparisons", () => {
  const estimate = (startAge: number, monthlyTodayDollars: number) => ({
    startAge,
    monthlyTodayDollars,
  });

  it("reports when age 65 catches an early claim and when a late claim catches age 65", () => {
    // Age 60 leads by 60 × $600. Age 65 gains $400/month and catches up in 90 months.
    // Age 65 leads age 70 by 60 × $1,000. Age 70 gains $500/month and catches up in 120 months.
    expect(breakEven([estimate(60, 600), estimate(65, 1_000), estimate(70, 1_500)])).toEqual({
      60: 72.5,
      65: null,
      70: 80,
    });
  });

  it("rounds up to the monthly payment that closes a partial-month gap", () => {
    // $9,600 / $200.01 takes 48 payments, versus 49 at $199.99.
    expect(breakEven([estimate(64, 800), estimate(65, 1_000.01)])[64]).toBe(69);
    expect(breakEven([estimate(64, 800), estimate(65, 999.99)])[64]).toBeCloseTo(69 + 1 / 12);
  });

  it("returns null without a positive head start, a faster payment, or a crossing by the horizon", () => {
    expect(breakEven([estimate(60, 600)])).toEqual({ 60: null });
    expect(
      breakEven([estimate(60, 0), estimate(64, 1_000), estimate(65, 1_000), estimate(66, 999), estimate(70, 1_100)]),
    ).toEqual({ 60: null, 64: null, 65: null, 66: null, 70: null });
    expect(breakEven([estimate(65, 600), estimate(70, 700)])[70]).toBe(100);
  });
});
