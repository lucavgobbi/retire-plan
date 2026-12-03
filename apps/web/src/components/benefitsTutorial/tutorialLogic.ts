import {
  estimateCpp,
  estimateCppAllAges,
  estimateOas,
  futureEarningsKind,
  oasRecoveryTaxFor,
  oasRecoveryThresholdFor,
  yampeFor,
  ympeFor,
  type CppBenefitEstimate,
  type CppEarningsYear,
  type CppEstimate,
  type CppEstimateInput,
  type CppOasData,
  type IncomePlan,
  type OasBenefitEstimate,
  type OasEstimate,
  type OasEstimateInput,
  type Plan,
} from "@retire-plan/engine";
import type { BenefitTarget, StreamValues } from "../../domain/actions";
import { DEFAULT_SCENARIO_BASE } from "../../domain/defaults";
import { findBenefitIncome, resolveBenefitLink, type BenefitKind } from "../../store/benefitLink";
import { benefitApplyEffect, resolveBenefitTarget } from "../../store/reducer";

export interface TutorialDraft {
  historyMode: "paste" | "quick" | "table";
  pasteText: string;
  history: CppEarningsYear[];
  noPastContributions: boolean;
  quick: { startAge: number; ratioOfYmpe: number };
  futureEarnings: CppEstimateInput["futureEarnings"];
  wageGrowth: number;
  childRearing: { childBirthYear: number; primaryCaregiver: boolean }[];
  cppStartAge: number;
  oas: { residenceYearsAt65: number; livingInCanada: boolean; startAge: number };
}

export interface TutorialContext {
  plan: Plan;
  inflation: number;
  currentYear: number;
  data: CppOasData;
  retirementAge?: number;
}

export type TutorialStepId = "intro" | "history" | "future" | "adjustments" | "cppStart" | "oas" | "review";

const CPP_FIRST_YEAR = 1966;
const MIN_CPP_AGE = 18;
const DEFAULT_CLAIM_AGE = 65;
const MAX_BREAK_EVEN_AGE = 100;
const MONTHS_PER_YEAR = 12;
export const TUTORIAL_BOUNDS = {
  quickStartAge: { min: 10, max: 100 },
  earningsRatio: { min: 0, max: 10 },
  untilAge: { min: MIN_CPP_AGE, max: 120 },
  wageGrowth: { min: -0.5, max: 0.5 },
  annualEarnings: { min: 0, max: Infinity },
  historyEarnings: { min: -Infinity, max: Infinity },
  childRearing: { minimumCaregiverAge: 12, maxChildren: 20 },
  cppStartAge: { min: 60, max: 70 },
  oasStartAge: { min: 65, max: 70 },
  oasResidenceYears: { min: 0, max: DEFAULT_CLAIM_AGE - MIN_CPP_AGE },
} as const;

function activeIncome(income: IncomePlan, age: number, retirementAge: number): boolean {
  return (
    age >= income.startAge &&
    (income.endAge === undefined || age <= income.endAge) &&
    !(income.kind === "employment" && income.endAtRetirement && age >= retirementAge)
  );
}

function incomeAtAge(income: IncomePlan, age: number): number {
  const base = income.annualAmount * (1 + income.raiseRate) ** (age - income.startAge);
  const bonusRate = income.kind === "employment" ? Math.max(0, income.bonusRate ?? 0) : 0;
  return base * (1 + bonusRate);
}

export function initialDraft(ctx: TutorialContext): TutorialDraft {
  const { plan, currentYear, inflation, data, retirementAge = DEFAULT_SCENARIO_BASE.retirementAge } = ctx;
  const { cpp, oas } = plan.benefitEstimates ?? {};
  const wageGrowth = cpp?.input.wageGrowth ?? inflation + 0.01;
  const age = currentYear - plan.profile.birthYear;
  const jobs = plan.incomes.filter((income) => income.kind === "employment");
  const salary = jobs.reduce(
    (total, job) => total + (activeIncome(job, age, retirementAge) ? incomeAtAge(job, age) : 0),
    0,
  );
  const ympe = ympeFor(currentYear, data, wageGrowth);
  const ratioOfYmpe = ympe > 0 ? Math.min(TUTORIAL_BOUNDS.earningsRatio.max, Math.max(0, salary / ympe)) : 0;
  const stopAges = jobs.map((job) => {
    // Plan end ages include the last paid year. The CPP projection stops before untilAge.
    const endExclusive = job.endAge === undefined ? retirementAge : job.endAge + 1;
    return job.endAtRetirement ? Math.min(retirementAge, endExclusive) : endExclusive;
  });
  const defaultStopAge = Math.min(
    TUTORIAL_BOUNDS.cppStartAge.max + 1,
    Math.max(MIN_CPP_AGE, ...(stopAges.length ? stopAges : [retirementAge])),
  );
  const savedFuture = cpp?.input.futureEarnings;
  let futureEarnings: TutorialDraft["futureEarnings"] = { untilAge: defaultStopAge, ratioOfYmpe };
  if (savedFuture) {
    if ("annual" in savedFuture && typeof savedFuture.annual === "number") {
      const years = currentYear - (cpp?.annualAsOfYear ?? currentYear);
      futureEarnings = { untilAge: savedFuture.untilAge, annual: savedFuture.annual * (1 + wageGrowth) ** years };
    } else if ("ratioOfYmpe" in savedFuture) {
      futureEarnings = { untilAge: savedFuture.untilAge, ratioOfYmpe: savedFuture.ratioOfYmpe };
    }
  }

  return {
    historyMode: cpp?.historyEntryMode ?? (cpp ? "table" : "paste"),
    pasteText: "",
    history: cpp?.input.history.map((row) => ({ ...row })) ?? [],
    noPastContributions: cpp?.input.history.length === 0,
    quick: cpp?.quick ? { ...cpp.quick } : { startAge: MIN_CPP_AGE, ratioOfYmpe },
    futureEarnings,
    wageGrowth,
    childRearing:
      cpp?.input.childRearing?.map(({ childBirthYear }) => ({ childBirthYear, primaryCaregiver: true })) ?? [],
    cppStartAge: cpp?.input.startAge ?? DEFAULT_CLAIM_AGE,
    oas: {
      residenceYearsAt65: Math.min(
        oas?.input.residenceYearsAt65 ?? TUTORIAL_BOUNDS.oasResidenceYears.max,
        TUTORIAL_BOUNDS.oasResidenceYears.max,
      ),
      livingInCanada: oas?.input.livingInCanada ?? true,
      startAge: oas?.input.startAge ?? DEFAULT_CLAIM_AGE,
    },
  };
}

export function firstHistoryYear(birthYear: number): number {
  return Math.max(CPP_FIRST_YEAR, birthYear + MIN_CPP_AGE);
}

function contributionColumns(line: string): string[] {
  const [, year, separator = "", rest = ""] = /^(\d{4}|"\d{4}")( *[\t;,] *| +)(.*)$/.exec(line) ?? [];
  if (year === undefined) return [];
  const delimiter = separator.replaceAll(" ", "");
  if (delimiter === ",") {
    // Only consume trailing columns after a quoted CSV earnings cell.
    return [year, /^"([^"]+)"\s*(?:,|$)/.exec(rest)?.[1] ?? rest];
  }
  const [amount] = rest.split(delimiter || / {2,}/, 1);
  return [year, amount ?? ""];
}

export function parseContributionPaste(
  text: string,
  { birthYear, currentYear }: { birthYear: number; currentYear: number },
): { rows: CppEarningsYear[]; issues: { line: number; text: string; reason: string }[] } {
  const rows: CppEarningsYear[] = [];
  const issues: { line: number; text: string; reason: string }[] = [];
  const minYear = firstHistoryYear(birthYear);
  const seen = new Set<number>();
  const moneyValue =
    /^(?:[+-]?\s*\$\s*|\$\s*[+-]?\s*|[+-]?)(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:\.\d+)?$/;

  for (const [index, raw] of text.split(/\r\n|\n|\r/).entries()) {
    const line = raw.trim();
    if (!line || /^"?year"?(?=$|[\s,;])/i.test(line)) continue;
    const [yearCell, amountCell] = contributionColumns(line).map((cell) =>
      cell
        .trim()
        .replace(/^"(.*)"$/, "$1")
        .trim(),
    );
    const year = Number(yearCell);
    const pensionableEarnings = Number(amountCell?.replace(/[,\s$]/g, ""));
    let reason: string | undefined;
    if (
      !/^\d{4}$/.test(yearCell ?? "") ||
      !moneyValue.test(amountCell ?? "") ||
      !Number.isFinite(pensionableEarnings)
    ) {
      reason = "Enter a year followed by pensionable earnings.";
    } else if (year < minYear || year > currentYear) {
      reason = `Year must be between ${minYear} and ${currentYear}.`;
    } else if (seen.has(year)) {
      reason = `Year ${year} is listed more than once.`;
    }
    if (reason) {
      issues.push({ line: index + 1, text: raw, reason });
    } else {
      seen.add(year);
      rows.push({ year, pensionableEarnings });
    }
  }

  return { rows: rows.sort((a, b) => a.year - b.year), issues };
}

export function buildQuickHistory(
  birthYear: number,
  quick: TutorialDraft["quick"],
  currentYear: number,
  data: CppOasData,
): CppEarningsYear[] {
  const firstYear = Math.max(firstHistoryYear(birthYear), birthYear + quick.startAge);
  if (!Number.isInteger(firstYear) || !Number.isInteger(currentYear)) return [];
  // The future-earnings inputs govern the current year. Quick history covers completed years.
  return Array.from({ length: currentYear - firstYear }, (_, index) => {
    const year = firstYear + index;
    return { year, pensionableEarnings: ympeFor(year, data, 0) * quick.ratioOfYmpe };
  });
}

export function draftHistory(
  draft: TutorialDraft,
  birthYear: number,
  currentYear: number,
  data: CppOasData,
): CppEarningsYear[] {
  if (draft.noPastContributions) return [];
  return draft.historyMode === "quick"
    ? buildQuickHistory(birthYear, draft.quick, currentYear, data)
    : draft.history.map((row) => ({ ...row }));
}

export function futureEarningsInMode(
  draft: TutorialDraft,
  mode: "annual" | "ratio",
  ctx: TutorialContext,
): TutorialDraft["futureEarnings"] {
  const future = draft.futureEarnings;
  const ympe = ympeFor(ctx.currentYear, ctx.data, draft.wageGrowth);
  if (mode === "annual" && "ratioOfYmpe" in future) {
    return { untilAge: future.untilAge, annual: future.ratioOfYmpe * ympe };
  }
  if (mode === "ratio" && "annual" in future) {
    return { untilAge: future.untilAge, ratioOfYmpe: ympe > 0 ? future.annual / ympe : 0 };
  }
  return future;
}

export function quickMaximumRatio(ctx: TutorialContext): number {
  const ympe = ympeFor(ctx.currentYear, ctx.data, ctx.inflation + 0.01);
  return ympe > 0 ? yampeFor(ctx.currentYear, ctx.data, ctx.inflation + 0.01) / ympe : 1;
}

export function draftToCppInput(draft: TutorialDraft, ctx: TutorialContext): CppEstimateInput {
  const { birthYear } = ctx.plan.profile;
  return {
    birthYear,
    history: draftHistory(draft, birthYear, ctx.currentYear, ctx.data),
    futureEarnings: { ...draft.futureEarnings },
    childRearing: draft.childRearing
      .filter(({ primaryCaregiver }) => primaryCaregiver)
      .map(({ childBirthYear }) => ({ childBirthYear })),
    startAge: draft.cppStartAge,
    wageGrowth: draft.wageGrowth,
  };
}

export function draftToOasInput(draft: TutorialDraft, ctx: TutorialContext): OasEstimateInput {
  return { ...draft.oas, birthYear: ctx.plan.profile.birthYear, cpi: ctx.inflation };
}

export function draftToSaved(
  draft: TutorialDraft,
  ctx: TutorialContext,
): { cpp: CppBenefitEstimate; oas: OasBenefitEstimate } {
  const { cpp, oas } = ctx.plan.benefitEstimates ?? {};
  return {
    cpp: {
      input: draftToCppInput(draft, ctx),
      historyEntryMode: draft.historyMode,
      quick: { ...draft.quick },
      ...(futureEarningsKind(draft.futureEarnings) === "annual" && { annualAsOfYear: ctx.currentYear }),
      ...(cpp?.incomeId !== undefined && { incomeId: cpp.incomeId }),
    },
    oas: {
      input: draftToOasInput(draft, ctx),
      ...(oas?.incomeId !== undefined && { incomeId: oas.incomeId }),
    },
  };
}

export function estimateAll(
  draft: TutorialDraft,
  ctx: TutorialContext,
): { cpp: CppEstimate | null; cppByAge: CppEstimate[]; oas: OasEstimate | null; errors: string[] } {
  const errors: string[] = [];
  function attempt<T>(estimate: () => T): T | null {
    try {
      return estimate();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!errors.includes(message)) errors.push(message);
      return null;
    }
  }

  const options = { currentYear: ctx.currentYear, cpi: ctx.inflation };
  const cppInput = attempt(() => draftToCppInput(draft, ctx));
  return {
    cpp: cppInput && attempt(() => estimateCpp(cppInput, ctx.data, options)),
    cppByAge: (cppInput && attempt(() => estimateCppAllAges(cppInput, ctx.data, options))) ?? [],
    oas: attempt(() => estimateOas(draftToOasInput(draft, ctx), ctx.data, options)),
    errors,
  };
}

export function childRearingEffect(
  draft: TutorialDraft,
  ctx: TutorialContext,
): { monthlyWith: number; monthlyWithout: number; monthsDropped: number } | null {
  if (stepValidity(draft, "adjustments", ctx).length > 0) return null;
  try {
    const input = draftToCppInput(draft, ctx);
    const options = { currentYear: ctx.currentYear, cpi: ctx.inflation };
    const withChildren = estimateCpp(input, ctx.data, options);
    const withoutChildren = input.childRearing?.length
      ? estimateCpp({ ...input, childRearing: [] }, ctx.data, options)
      : withChildren;
    return {
      monthlyWith: withChildren.monthlyTodayDollars,
      monthlyWithout: withoutChildren.monthlyTodayDollars,
      monthsDropped: withChildren.monthsDroppedChildRearing,
    };
  } catch {
    return null;
  }
}

export function breakEven(
  cppByAge: readonly Pick<CppEstimate, "startAge" | "monthlyTodayDollars">[],
): Record<number, number | null> {
  const baseline = cppByAge.find(({ startAge }) => startAge === DEFAULT_CLAIM_AGE);
  return Object.fromEntries(
    cppByAge.map((estimate) => {
      if (!baseline || estimate.startAge === DEFAULT_CLAIM_AGE) return [estimate.startAge, null];
      const [earlier, later] = estimate.startAge < DEFAULT_CLAIM_AGE ? [estimate, baseline] : [baseline, estimate];
      const earlierCents = Math.round(earlier.monthlyTodayDollars * 100);
      const laterCents = Math.round(later.monthlyTodayDollars * 100);
      if (earlierCents <= 0 || laterCents <= earlierCents) return [estimate.startAge, null];

      // Constant real payments leave the later claim a fixed monthly gain to repay the earlier claim's head start.
      const headStartMonths = (later.startAge - earlier.startAge) * MONTHS_PER_YEAR;
      const monthsToCatchUp = Math.ceil((headStartMonths * earlierCents) / (laterCents - earlierCents));
      const age = later.startAge + monthsToCatchUp / MONTHS_PER_YEAR;
      return [estimate.startAge, age <= MAX_BREAK_EVEN_AGE ? age : null];
    }),
  );
}

export function streamValues(result: { annualAtStart: number }, startAge: number, inflation: number): StreamValues {
  return { annualAmount: result.annualAtStart, startAge, raiseRate: inflation };
}

export function benefitTargets(plan: Plan, kind: BenefitKind): { linked?: IncomePlan; unlinkedSameKind: IncomePlan[] } {
  const linked = resolveBenefitLink(plan, kind);
  const unlinkedSameKind = plan.incomes.filter(
    (income) => income.kind === kind && income !== linked && findBenefitIncome(plan, kind, income.id) === income,
  );
  return { linked, unlinkedSameKind };
}

export function defaultTarget(plan: Plan, kind: BenefitKind, originIncomeId?: string): BenefitTarget {
  const { linked, unlinkedSameKind } = benefitTargets(plan, kind);
  if (linked) return { mode: "linked" };
  const income =
    unlinkedSameKind.length === 1 ? unlinkedSameKind[0] : unlinkedSameKind.find(({ id }) => id === originIncomeId);
  return income ? { mode: "existing", incomeId: income.id } : { mode: "new" };
}

export function applyPreview(
  plan: Plan,
  draft: TutorialDraft,
  results: Pick<ReturnType<typeof estimateAll>, "cpp" | "oas">,
  targets: Record<BenefitKind, BenefitTarget>,
): Record<BenefitKind, ReturnType<typeof benefitApplyEffect>> {
  const noEstimate = { action: "none", endAgeCleared: false } as const;
  return {
    cpp: results.cpp ? benefitApplyEffect(plan, "cpp", targets.cpp, draft.cppStartAge) : noEstimate,
    oas: results.oas
      ? benefitApplyEffect(plan, "oas", targets.oas, results.oas.eligible ? draft.oas.startAge : undefined)
      : noEstimate,
  };
}

export function recoveryTaxWarning(
  ctx: TutorialContext,
  oasAnnualAtStart: number,
  {
    oasStartAge,
    cpp,
    cppTarget = defaultTarget(ctx.plan, "cpp"),
    oasTarget = defaultTarget(ctx.plan, "oas"),
  }: {
    oasStartAge: number;
    cpp?: Pick<CppEstimate, "startAge" | "annualAtStart"> | null;
    cppTarget?: BenefitTarget;
    oasTarget?: BenefitTarget;
  },
): { applies: boolean; message: string } | null {
  if (
    !Number.isFinite(oasAnnualAtStart) ||
    oasAnnualAtStart <= 0 ||
    !wholeNumberIn(oasStartAge, TUTORIAL_BOUNDS.oasStartAge)
  ) {
    return null;
  }
  const { plan, inflation, retirementAge = DEFAULT_SCENARIO_BASE.retirementAge } = ctx;
  const cppEffect = cpp && benefitApplyEffect(plan, "cpp", cppTarget, cpp.startAge);
  const replacedOas = resolveBenefitTarget(plan, "oas", oasTarget);
  const otherIncome = plan.incomes.reduce((total, income) => {
    if (income === cppEffect?.income || income === replacedOas || !activeIncome(income, oasStartAge, retirementAge)) {
      return total;
    }
    return total + incomeAtAge(income, oasStartAge);
  }, 0);
  const cppEndAge = cppEffect?.endAgeCleared ? undefined : cppEffect?.income?.endAge;
  const cppIncome =
    cpp && cpp.startAge <= oasStartAge && (cppEndAge === undefined || oasStartAge <= cppEndAge)
      ? cpp.annualAtStart * (1 + inflation) ** (oasStartAge - cpp.startAge)
      : 0;
  const netIncome = otherIncome + cppIncome + oasAnnualAtStart;
  if (!Number.isFinite(netIncome)) return null;

  const startYear = plan.profile.birthYear + oasStartAge;
  const recovery = Math.min(oasAnnualAtStart, oasRecoveryTaxFor(netIncome, startYear));
  const threshold = formatDollars(oasRecoveryThresholdFor(startYear));
  const message =
    recovery > 0
      ? `Scheduled taxable income exceeds the ${threshold} OAS recovery threshold in ${startYear}. Recovery tax could reduce annual OAS by ${formatDollars(recovery)}.`
      : `Scheduled taxable income is at or below the ${threshold} OAS recovery threshold in ${startYear}.`;
  return { applies: recovery > 0, message: `${message} This estimate excludes withdrawals and investment income.` };
}

function formatDollars(amount: number): string {
  return amount.toLocaleString("en-CA", { style: "currency", currency: "CAD" });
}

function wholeNumberIn(value: number, bounds: { min: number; max: number }): boolean {
  return Number.isInteger(value) && numberIn(value, bounds);
}

function numberIn(value: number, { min, max }: { min: number; max: number }): boolean {
  return Number.isFinite(value) && value >= min && value <= max;
}

export function stepValidity(draft: TutorialDraft, step: TutorialStepId, ctx: TutorialContext): string[] {
  const errors: string[] = [];
  const { birthYear } = ctx.plan.profile;
  switch (step) {
    case "intro":
      return [];
    case "history": {
      if (!wholeNumberIn(birthYear, { min: CPP_FIRST_YEAR - 60, max: 2200 }))
        errors.push("Enter a valid birth year in the plan.");
      if (draft.noPastContributions) return errors;
      const emptyHistory = "Enter at least one earnings year or confirm that you have no past CPP contributions.";
      if (draft.historyMode === "quick") {
        if (!wholeNumberIn(draft.quick.startAge, TUTORIAL_BOUNDS.quickStartAge))
          errors.push("Enter a whole work start age from 10 to 100.");
        if (!numberIn(draft.quick.ratioOfYmpe, TUTORIAL_BOUNDS.earningsRatio)) {
          errors.push("Enter quick earnings between 0% and 1,000% of the yearly maximum.");
        }
        if (errors.length === 0 && draftHistory(draft, birthYear, ctx.currentYear, ctx.data).length === 0)
          errors.push(emptyHistory);
        return errors;
      }
      const minYear = firstHistoryYear(birthYear);
      if (draft.history.length === 0) errors.push(emptyHistory);
      const seen = new Set<number>();
      for (const [index, row] of draft.history.entries()) {
        if (!row || !wholeNumberIn(row.year, { min: minYear, max: ctx.currentYear })) {
          errors.push(`Enter a whole year between ${minYear} and ${ctx.currentYear} in row ${index + 1}.`);
        } else if (seen.has(row.year)) {
          errors.push(`Year ${row.year} is listed more than once.`);
        } else {
          seen.add(row.year);
        }
        if (row && !numberIn(row.pensionableEarnings, TUTORIAL_BOUNDS.historyEarnings))
          errors.push(`Enter earnings in row ${index + 1}.`);
      }
      return errors;
    }
    case "future": {
      const future = draft.futureEarnings;
      if (!wholeNumberIn(future.untilAge, TUTORIAL_BOUNDS.untilAge)) {
        errors.push("Enter a whole age from 18 to 120 for when CPP contributions stop.");
      }
      const kind = futureEarningsKind(future);
      if (kind === null) {
        errors.push("Enter one future earnings amount or percentage of the yearly maximum.");
      } else if (
        (kind === "annual" && "annual" in future && !numberIn(future.annual, TUTORIAL_BOUNDS.annualEarnings)) ||
        (kind === "ratio" && "ratioOfYmpe" in future && !numberIn(future.ratioOfYmpe, TUTORIAL_BOUNDS.earningsRatio))
      ) {
        errors.push("Enter non-negative annual earnings or earnings between 0% and 1,000% of the yearly maximum.");
      }
      if (!numberIn(draft.wageGrowth, TUTORIAL_BOUNDS.wageGrowth)) errors.push("Enter wage growth from −50% to 50%.");
      return errors;
    }
    case "adjustments": {
      // The tutorial uses a minimum claimant age of 12 as a plausibility check for entered birth years.
      const { minimumCaregiverAge, maxChildren } = TUTORIAL_BOUNDS.childRearing;
      const minYear = birthYear + minimumCaregiverAge;
      if (draft.childRearing.length > maxChildren) errors.push(`Enter up to ${maxChildren} child birth years.`);
      if (
        [...draft.childRearing].some(
          (child) => !child || !wholeNumberIn(child.childBirthYear, { min: minYear, max: ctx.currentYear }),
        )
      ) {
        errors.push(`Enter a whole birth year from ${minYear} to ${ctx.currentYear} for each child.`);
      }
      return errors;
    }
    case "cppStart":
      return wholeNumberIn(draft.cppStartAge, TUTORIAL_BOUNDS.cppStartAge)
        ? []
        : ["Enter a whole CPP start age from 60 to 70."];
    case "oas":
      if (!wholeNumberIn(draft.oas.startAge, TUTORIAL_BOUNDS.oasStartAge))
        errors.push("Enter a whole OAS start age from 65 to 70.");
      if (!numberIn(draft.oas.residenceYearsAt65, TUTORIAL_BOUNDS.oasResidenceYears)) {
        errors.push("Enter up to 47 years of Canadian residence between ages 18 and 65.");
      }
      if (!numberIn(ctx.inflation, { min: -0.5, max: 0.5 })) errors.push("Inflation must be between −50% and 50%.");
      return errors;
    case "review":
      return (["history", "future", "adjustments", "cppStart", "oas"] as const).flatMap((prior) =>
        stepValidity(draft, prior, ctx),
      );
  }
}
