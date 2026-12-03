import { lastPublishedYmpeYear, SECOND_ADDITIONAL_START, yampeFromYmpe, ympeFor, type CppOasData } from "./cppOasData";

const MONTHS_PER_YEAR = 12;
const CPP_FIRST_YEAR = 1966; // CPP Act s. 49.
const MIN_CONTRIBUTION_AGE = 18; // CPP Act s. 49.
const MIN_CLAIM_AGE = 60; // CPP Act s. 67(3.1)(a).
const STANDARD_CLAIM_AGE = 65; // CPP Act ss. 46(3.1), 48(3).
const MAX_CLAIM_AGE = 70; // CPP Act ss. 46(3.1), 49(b).
const MIN_BASE_MONTHS = 120; // CPP Act ss. 42(1), 48(4), excluding disability provisions.
const ADDITIONAL_MONTHS = 480; // CPP Act ss. 48.1–48.2.
const FIRST_ADDITIONAL_START = 2019; // CPP Act s. 49.1.
const FIXED_YBE_START = 1996; // CRA historical contribution table, linked in data/benefits/SOURCES.md.
const MPEA_YEARS = 5; // CPP Act s. 42(1).
const CHILD_REARING_YEARS = 7; // CPP Act s. 42(1).
const CHILD_REARING_LOOKBACK_YEARS = 5; // CPP Act ss. 53.3(1), 53.4(1).
const MIN_CHILD_REARING_LOOKBACK_YEARS = 3; // CPP Act ss. 53.3(1), 53.4(1), 36-month minimum.
const FIRST_ADDITIONAL_SHORT_LOOKBACK_CREDIT = 0.4; // CPP Act s. 53.3(1), term Q.
const GENERAL_DROPOUT_PERCENT = 17; // CPP Act s. 48(4)(a).
const BASE_REPLACEMENT_RATE = 0.25; // CPP Act s. 46(1)(a).
const FIRST_ADDITIONAL_REPLACEMENT_RATE = 0.0833; // CPP Act s. 46(1)(b).
const SECOND_ADDITIONAL_REPLACEMENT_RATE = 0.3333; // CPP Act s. 46(1)(c).
const EARLY_CLAIM_REDUCTION_PER_MONTH = 0.006; // CPP Act s. 46(3.1), CPP Regulations s. 78.3.
const LATE_CLAIM_INCREASE_PER_MONTH = 0.007; // CPP Act s. 46(3.1), CPP Regulations s. 78.4.
const DEFAULT_CPI = 0.02;

export interface CppEarningsYear {
  year: number;
  pensionableEarnings: number;
}

export interface CppEstimateInput {
  birthYear: number;
  history: CppEarningsYear[];
  futureEarnings:
    | { untilAge: number; ratioOfYmpe: number }
    | {
        untilAge: number;
        /** Annual earnings in current-year dollars, indexed at wageGrowth for each projected year. */
        annual: number;
      };
  childRearing?: { childBirthYear: number }[];
  startAge: number;
  wageGrowth: number;
}

export interface CppEstimateOptions {
  currentYear?: number;
  cpi?: number;
}

export function futureEarningsKind(fe: unknown): "annual" | "ratio" | null {
  if (typeof fe !== "object" || fe === null) return null;
  const { annual, ratioOfYmpe } = fe as Record<string, unknown>;
  const hasAnnual = typeof annual === "number";
  const hasRatio = typeof ratioOfYmpe === "number";
  if (hasAnnual === hasRatio || !Number.isFinite(hasAnnual ? annual : ratioOfYmpe)) return null;
  return hasAnnual ? "annual" : "ratio";
}

export interface CppEstimate {
  startAge: number;
  monthlyAtStart: number;
  annualAtStart: number;
  monthlyTodayDollars: number;
  /** Monthly amounts in start-year dollars before the claim-age factor. */
  components: { base: number; firstAdditional: number; secondAdditional: number };
  ageFactor: number;
  monthsCounted: number;
  monthsDroppedGeneral: number;
  monthsDroppedChildRearing: number;
  notes: string[];
}

export interface CppEarningsMonth {
  year: number;
  earnings: number;
}

export interface CppPensionableYear extends CppEarningsYear {
  ympe: number;
  yampe: number;
}

function firstContributoryYear(birthYear: number): number {
  if (!Number.isInteger(birthYear)) throw new RangeError("CPP birth year must be a whole year.");
  return Math.max(CPP_FIRST_YEAR, birthYear + MIN_CONTRIBUTION_AGE);
}

/** Each entry is one contributory month. Whole-year inputs assume January boundaries. */
export function contributoryPeriod(birthYear: number, startAge: number): number[] {
  const firstYear = firstContributoryYear(birthYear);
  const startYear = birthYear + Math.min(startAge, MAX_CLAIM_AGE);
  if (startYear < firstYear) throw new RangeError("CPP claim year cannot precede the contributory period.");
  return Array.from({ length: (startYear - firstYear) * MONTHS_PER_YEAR }, (_, month) => {
    return firstYear + Math.floor(month / MONTHS_PER_YEAR);
  });
}

export function adjustEarnings(annualEarnings: number, ympe: number, mpea: number): number {
  if (ympe <= 0) return 0;
  return (Math.max(0, Math.min(annualEarnings, ympe)) / ympe) * (mpea / MONTHS_PER_YEAR);
}

export function applyChildRearingDropout(
  months: readonly CppEarningsMonth[],
  childBirthYears: readonly number[],
): CppEarningsMonth[] {
  const average = sum(months.map(({ earnings }) => earnings)) / Math.max(months.length, MIN_BASE_MONTHS);
  const eligible = months
    .map(({ year, earnings }, index) => ({ year, earnings, index }))
    .filter(
      ({ year, earnings }) =>
        earnings < average && childBirthYears.some((birth) => year >= birth && year < birth + CHILD_REARING_YEARS),
    )
    .sort((a, b) => a.earnings - b.earnings);
  const limit = Math.max(0, months.length - MIN_BASE_MONTHS);
  const dropped = new Set(eligible.slice(0, limit).map(({ index }) => index));
  return months.filter((_, index) => !dropped.has(index));
}

function dropLowestMonths(months: readonly CppEarningsMonth[], count: number): CppEarningsMonth[] {
  return [...months].sort((a, b) => a.earnings - b.earnings).slice(count);
}

export function applyGeneralDropout(months: readonly CppEarningsMonth[]): CppEarningsMonth[] {
  // CPP Act s. 48(4)(a) counts any fractional month as a whole month.
  const percentageMonths = Math.ceil((months.length * GENERAL_DROPOUT_PERCENT) / 100);
  const count = Math.max(0, Math.min(percentageMonths, months.length - MIN_BASE_MONTHS));
  return dropLowestMonths(months, count);
}

function baseAfterDropouts(months: readonly CppEarningsMonth[], yearAt65: number) {
  const post65Months = months.filter(({ year }) => year >= yearAt65).length;
  const post65Dropout = Math.min(post65Months, Math.max(0, months.length - MIN_BASE_MONTHS));
  const afterPost65 = dropLowestMonths(months, post65Dropout);
  const counted = applyGeneralDropout(afterPost65);
  return {
    monthly: baseComponent(counted),
    monthsCounted: counted.length,
    monthsDroppedGeneral: afterPost65.length - counted.length,
  };
}

export function baseComponent(months: readonly CppEarningsMonth[]): number {
  return (
    (BASE_REPLACEMENT_RATE * sum(months.map(({ earnings }) => earnings))) / Math.max(months.length, MIN_BASE_MONTHS)
  );
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function additionalMonthly(earnings: number[], replacementRate: number): number {
  return (replacementRate * sum(earnings.sort((a, b) => b - a).slice(0, ADDITIONAL_MONTHS))) / ADDITIONAL_MONTHS;
}

/** Each month refers to its annual earnings and ceilings. */
export function firstAdditional(
  months: readonly CppPensionableYear[],
  mpea: number,
  data: CppOasData,
  childBirthYears: readonly number[] = [],
): number {
  const eligibleMonths = months.filter(({ year }) => year >= FIRST_ADDITIONAL_START);
  const years = new Map(eligibleMonths.map((month) => [month.year, month]));
  const earnings = new Map(
    [...years].map(([year, { pensionableEarnings, ympe }]) => [
      year,
      pensionableEarnings > data.ybe ? Math.min(pensionableEarnings, ympe) : 0,
    ]),
  );
  applyChildRearingDropIn(
    years,
    earnings,
    childBirthYears,
    ({ ympe }) => ympe,
    data.ybe,
    FIRST_ADDITIONAL_SHORT_LOOKBACK_CREDIT,
  );
  return additionalMonthly(
    eligibleMonths.map(({ year, ympe }) => {
      const phaseIn = data.firstAdditionalPhaseIn[year] ?? 1;
      return adjustEarnings(earnings.get(year) ?? 0, ympe, mpea) * phaseIn;
    }),
    FIRST_ADDITIONAL_REPLACEMENT_RATE,
  );
}

export function secondAdditional(
  months: readonly CppPensionableYear[],
  mpea: number,
  childBirthYears: readonly number[] = [],
): number {
  const eligibleMonths = months.filter(({ year }) => year >= SECOND_ADDITIONAL_START);
  const years = new Map(eligibleMonths.map((month) => [month.year, month]));
  const earnings = new Map(
    [...years].map(([year, { pensionableEarnings, ympe, yampe }]) => [
      year,
      Math.max(0, Math.min(pensionableEarnings, yampe) - ympe),
    ]),
  );
  applyChildRearingDropIn(years, earnings, childBirthYears, ({ ympe, yampe }) => yampe - ympe);
  return additionalMonthly(
    eligibleMonths.map(({ year, ympe }) => adjustEarnings(earnings.get(year) ?? 0, ympe, mpea)),
    SECOND_ADDITIONAL_REPLACEMENT_RATE,
  );
}

// With January boundaries, the month-weighted lookback in ss. 53.3–53.4 reduces to whole years.
function applyChildRearingDropIn(
  years: ReadonlyMap<number, CppPensionableYear>,
  earnings: Map<number, number>,
  childBirthYears: readonly number[],
  ceiling: (year: CppPensionableYear) => number,
  exemption = 0,
  shortLookbackCredit = 0,
): void {
  if (childBirthYears.length === 0) return;
  // CPP Act ss. 53.3(2) and 53.4(2) calculate each child's credit independently.
  const actualEarnings = new Map(earnings);
  for (const birthYear of new Set(childBirthYears)) {
    const priorYears = [...years.values()].filter(
      ({ year }) => year >= birthYear - CHILD_REARING_LOOKBACK_YEARS && year < birthYear,
    );
    const ratios = priorYears.map((prior) => {
      const limit = ceiling(prior);
      return limit > 0 ? (actualEarnings.get(prior.year) ?? 0) / limit : 0;
    });
    const missingYears = Math.max(0, MIN_CHILD_REARING_LOOKBACK_YEARS - priorYears.length);
    const creditFraction = (sum(ratios) + missingYears * shortLookbackCredit) / (priorYears.length + missingYears);
    for (const current of years.values()) {
      if (current.year < birthYear || current.year >= birthYear + CHILD_REARING_YEARS) continue;
      const credit = creditFraction * ceiling(current);
      if (credit > exemption && credit > (earnings.get(current.year) ?? 0)) earnings.set(current.year, credit);
    }
  }
}

/** Official claim-age multipliers for whole-year estimates. */
export function cppClaimAgeFactor(startAge: number): number | null {
  if (!Number.isInteger(startAge) || startAge < MIN_CLAIM_AGE || startAge > MAX_CLAIM_AGE) return null;
  const monthsDeferred = (startAge - STANDARD_CLAIM_AGE) * MONTHS_PER_YEAR;
  return 1 + monthsDeferred * (monthsDeferred < 0 ? EARLY_CLAIM_REDUCTION_PER_MONTH : LATE_CLAIM_INCREASE_PER_MONTH);
}

function pensionableYears(period: number[], input: CppEstimateInput, data: CppOasData, currentYear: number) {
  const futureEarnings: { untilAge: number; annual?: number; ratioOfYmpe?: number } = input.futureEarnings;
  const projectionKind = futureEarningsKind(futureEarnings);
  if (projectionKind === null)
    throw new TypeError("CPP future earnings require one finite annual amount or YMPE ratio.");

  const history = new Map<number, number>();
  const negativeYears: number[] = [];
  const ignoredFutureYears = new Set<number>();
  for (const { year, pensionableEarnings } of input.history) {
    if (!Number.isInteger(year)) throw new RangeError("CPP earnings history years must be whole years.");
    if (!Number.isFinite(pensionableEarnings)) throw new RangeError(`CPP earnings for ${year} must be finite.`);
    if (year > currentYear) {
      ignoredFutureYears.add(year);
      continue;
    }
    if (history.has(year)) throw new Error(`CPP earnings history contains duplicate year ${year}.`);
    if (pensionableEarnings < 0) negativeYears.push(year);
    history.set(year, Math.max(0, pensionableEarnings));
  }
  const firstProjectionYear = history.size > 0 ? Math.min(currentYear, Math.max(...history.keys()) + 1) : currentYear;
  const years = new Map<number, CppPensionableYear>();
  const gapYears: number[] = [];
  for (const year of new Set(period)) {
    const ympe = ympeFor(year, data, input.wageGrowth);
    let earnings = history.get(year);
    if (earnings === undefined && year >= firstProjectionYear && year < input.birthYear + futureEarnings.untilAge) {
      if (year < currentYear) gapYears.push(year);
      earnings =
        projectionKind === "annual"
          ? futureEarnings.annual! * (1 + input.wageGrowth) ** (year - currentYear)
          : futureEarnings.ratioOfYmpe! * ympe;
      if (earnings < 0) {
        negativeYears.push(year);
        earnings = 0;
      }
    }
    earnings ??= 0;
    // Older statement earnings already reflect their year's basic exemption.
    const pensionableEarnings = year >= FIXED_YBE_START && earnings <= data.ybe ? 0 : earnings;
    const yampe = data.yampe[year] ?? yampeFromYmpe(year, ympe);
    years.set(year, { year, pensionableEarnings, ympe, yampe });
  }
  return {
    months: period.map((year) => years.get(year)!),
    gapYears,
    negativeYears,
    ignoredFutureYears,
    hasHistory: history.size > 0,
  };
}

function roundCent(amount: number): number {
  return Math.round(amount * 100) / 100;
}

export function estimateCpp(
  input: CppEstimateInput,
  data: CppOasData,
  { currentYear = new Date().getFullYear(), cpi = DEFAULT_CPI }: CppEstimateOptions = {},
): CppEstimate {
  const factor = cppClaimAgeFactor(input.startAge);
  if (factor === null) throw new RangeError("CPP start age must be a whole number from 60 to 70.");
  if (!Number.isFinite(input.futureEarnings.untilAge) || input.futureEarnings.untilAge < MIN_CONTRIBUTION_AGE) {
    throw new RangeError("CPP future earnings stop age must be at least 18.");
  }
  if (!Number.isFinite(input.wageGrowth)) throw new RangeError("CPP wage growth must be finite.");
  if (!Number.isFinite(cpi) || cpi <= -1) throw new RangeError("CPP CPI must be finite and greater than -100%.");

  const startYear = input.birthYear + input.startAge;
  const period = contributoryPeriod(input.birthYear, input.startAge);
  const mpea =
    sum(Array.from({ length: MPEA_YEARS }, (_, offset) => ympeFor(startYear - offset, data, input.wageGrowth))) /
    MPEA_YEARS;
  const { months, gapYears, negativeYears, ignoredFutureYears, hasHistory } = pensionableYears(
    period,
    input,
    data,
    currentYear,
  );
  const indexedMonths = months.map(({ year, pensionableEarnings, ympe }) => ({
    year,
    earnings: adjustEarnings(pensionableEarnings, ympe, mpea),
  }));
  const childBirthYears = input.childRearing?.map(({ childBirthYear }) => childBirthYear) ?? [];
  const hasContributions = indexedMonths.some(({ earnings }) => earnings > 0);
  const creditedChildren = hasContributions ? childBirthYears : [];
  const first = firstAdditional(months, mpea, data, creditedChildren);
  const second = secondAdditional(months, mpea, creditedChildren);
  // CPP Act s. 48(2)–(4) removes child-rearing months, then post-65 months, then 17% of the remainder.
  const yearAt65 = input.birthYear + STANDARD_CLAIM_AGE;
  let base = baseAfterDropouts(indexedMonths, yearAt65);
  let monthsDroppedChildRearing = 0;
  if (creditedChildren.length > 0) {
    const afterChildRearing = applyChildRearingDropout(indexedMonths, creditedChildren);
    if (afterChildRearing.length < indexedMonths.length) {
      const baseWithChildRearing = baseAfterDropouts(afterChildRearing, yearAt65);
      // Apply the optional exclusion only if it raises the pension after the other drop-outs.
      if (
        roundCent((baseWithChildRearing.monthly + first + second) * factor) >
        roundCent((base.monthly + first + second) * factor)
      ) {
        base = baseWithChildRearing;
        monthsDroppedChildRearing = indexedMonths.length - afterChildRearing.length;
      }
    }
  }
  const monthly = (base.monthly + first + second) * factor;
  const monthlyAtStart = roundCent(monthly);
  const notes = ["CPP uses whole-year January boundaries. The claim year contributes zero months."];
  const lastPublishedYear = lastPublishedYmpeYear(data);
  if (currentYear > lastPublishedYear) {
    notes.push(
      `The CPP data checked on ${data.checkedOn} includes published YMPE through ${lastPublishedYear}. Later years use projections.`,
    );
  }
  if (startYear < currentYear && startYear < data.cppMaxAt65Monthly.year) {
    notes.push(
      `The CPP start year precedes the ${data.cppMaxAt65Monthly.year} benefits reference year. Current dollars use the assumed CPI.`,
    );
  }
  if (!hasHistory && period[0] !== undefined && period[0] < currentYear) {
    notes.push(`No earnings history. Years before ${currentYear} count as zero.`);
  }
  if (ignoredFutureYears.size > 0) {
    notes.push(`CPP ignored future-dated history years ${[...ignoredFutureYears].sort((a, b) => a - b).join(", ")}.`);
  }
  if (gapYears.length > 0)
    notes.push(`CPP estimated missing earnings using your projection for ${gapYears.join(", ")}.`);
  if (negativeYears.length > 0)
    notes.push(`CPP treated negative earnings as zero for ${negativeYears.sort((a, b) => a - b).join(", ")}.`);
  if (base.monthsCounted < MIN_BASE_MONTHS)
    notes.push("Fewer than 120 contributory months. Base earnings are averaged over 120 months.");

  return {
    startAge: input.startAge,
    monthlyAtStart,
    annualAtStart: roundCent(monthlyAtStart * MONTHS_PER_YEAR),
    monthlyTodayDollars: roundCent(monthly / (1 + cpi) ** (startYear - currentYear)),
    components: {
      base: roundCent(base.monthly),
      firstAdditional: roundCent(first),
      secondAdditional: roundCent(second),
    },
    ageFactor: factor,
    monthsCounted: base.monthsCounted,
    monthsDroppedGeneral: base.monthsDroppedGeneral,
    monthsDroppedChildRearing,
    notes,
  };
}

/** Estimates claim ages in ascending order, skipping ages before the contributory period. */
export function estimateCppAllAges(
  input: CppEstimateInput,
  data: CppOasData,
  options?: CppEstimateOptions,
): CppEstimate[] {
  const firstClaimAge = Math.max(MIN_CLAIM_AGE, firstContributoryYear(input.birthYear) - input.birthYear);
  return Array.from({ length: MAX_CLAIM_AGE - firstClaimAge + 1 }, (_, index) =>
    estimateCpp({ ...input, startAge: firstClaimAge + index }, data, options),
  );
}
