// Lane B (Task 3/4). Structural validation of persisted/exported shapes.
//
// The engine's `validatePlan` is the SEMANTIC check and stays the final gate, but it
// assumes shape-valid inputs (`plan.accounts.map(...)` would throw on garbage JSON).
// This module is the plain-language STRUCTURAL check that makes persistence and import
// safe before anything semantic runs. All functions take `unknown` and return error
// strings; an empty array means "shape-valid for this SCHEMA_VERSION".
//
// Layers (checked in order where layered):
//   SC taupe checks (this module)  →  migrations (schema version)  →  plan semantics
//   (engine validatePlan)  →  import/parse result  {ok:false, errors:[...]}  when any
//   layer objects. Nothing here ever mutates or wipes data (see db.ts recovery flow).
import type { Plan } from "../domain/types";
import { HISTORICAL_DATASET, MAX_END_AGE, futureEarningsKind, validatePlan } from "@retire-plan/engine";

/** Current PlanFile JSON payload version (NOT the IndexedDB layout version; see db.ts). */
export const SCHEMA_VERSION = 3;

// --- tiny shape helpers (no deps; keep in sync with domain/types.ts by review) ---

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function isString(value: unknown): value is string {
  return typeof value === "string";
}
export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
export function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}
export function isIsoDateString(value: unknown): value is string {
  return isString(value) && !Number.isNaN(Date.parse(value));
}
function isEnum<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return isString(value) && (allowed as readonly string[]).includes(value);
}

// --- enum registries (structural gate; mirror the engine types in packages/
// engine/src/types.ts — the engine's validatePlan does NOT reject unknown
// enum values, and numbered/typed stats silently drop unsupported rows) ---

export const ACCOUNT_TYPES = ["tfsa", "rrsp", "nonreg", "cash"] as const;
export const ASSET_KINDS = ["primary-home", "other"] as const;
export const DEBT_KINDS = ["mortgage"] as const;
export const INCOME_KINDS = ["employment", "cpp", "oas", "other", "tax-refund"] as const;
export const SAVINGS_TARGETS = ["rrsp-match", "rrsp", "tfsa", "nonreg", "cash", "mortgage-prepay"] as const;
/** The tax tables ship Ontario-only today; the engine profile type is literally "ON". */
export const SUPPORTED_PROVINCES = ["ON"] as const;
export const WITHDRAWAL_STRATEGIES = ["manual", "tax-minimizing"] as const;
export const PROJECTION_TABS = ["charts", "cashflow", "compare"] as const;
export const MIN_INFLATION_RATE = -0.5;
export const MAX_INFLATION_RATE = 0.5;

function validateProjectionPreferences(value: Record<string, unknown>, label: string): string[] {
  const errors: string[] = [];
  if (value.projectionSankeyShowAccounts !== undefined && typeof value.projectionSankeyShowAccounts !== "boolean") {
    errors.push(`${label} projectionSankeyShowAccounts must be a boolean when present.`);
  }
  if (value.projectionTodaysDollars !== undefined && typeof value.projectionTodaysDollars !== "boolean") {
    errors.push(`${label} projectionTodaysDollars must be a boolean when present.`);
  }
  if (
    value.projectionInflationRate !== undefined &&
    (!isFiniteNumber(value.projectionInflationRate) ||
      value.projectionInflationRate < MIN_INFLATION_RATE ||
      value.projectionInflationRate > MAX_INFLATION_RATE)
  ) {
    errors.push(`${label} projectionInflationRate must be a fraction from -0.5 to 0.5 when present.`);
  }
  if (value.projectionActiveTab !== undefined && !isEnum(value.projectionActiveTab, PROJECTION_TABS)) {
    errors.push(`${label} projectionActiveTab must be "charts", "cashflow", or "compare" when present.`);
  }
  if (
    value.projectionComparisonActiveTab !== undefined &&
    !isEnum(value.projectionComparisonActiveTab, ["charts", "cashflow"])
  ) {
    errors.push(`${label} projectionComparisonActiveTab must be "charts" or "cashflow" when present.`);
  }
  const selection = value.projectionComparison;
  if (
    selection !== undefined &&
    (!isRecord(selection) ||
      !isString(selection.baselineId) ||
      !Array.isArray(selection.alternativeIds) ||
      !selection.alternativeIds.every(isString))
  ) {
    errors.push(`${label} projectionComparison requires a baseline ID and a list of alternative IDs.`);
  }
  if (value.projectionSankeyRange !== undefined) {
    const range = value.projectionSankeyRange;
    if (
      !isRecord(range) ||
      !isInteger(range.startYear) ||
      !isInteger(range.endYear) ||
      (range.startYear as number) > (range.endYear as number)
    ) {
      errors.push(
        `${label} projectionSankeyRange must be { startYear, endYear } whole calendar years with startYear <= endYear when present.`,
      );
    }
  }
  return errors;
}

function validateScenarioOptions(value: Record<string, unknown>, label: string): string[] {
  const errors: string[] = [];
  const benefits = value.benefits;
  if (benefits !== undefined) {
    if (
      !isRecord(benefits) ||
      Object.keys(benefits).length !== 3 ||
      !["cpp", "oas", "gis"].every((key) => typeof benefits[key] === "boolean")
    ) {
      errors.push(`${label} benefits must contain boolean cpp, oas, and gis options.`);
    } else if (benefits.oas === false && benefits.gis === true) {
      errors.push(`${label} benefits cannot enable GIS when OAS is disabled.`);
    }
  }
  if (value.payroll !== undefined) {
    const payroll = value.payroll;
    if (
      !isRecord(payroll) ||
      Object.keys(payroll).length !== 3 ||
      !["cpp", "ei", "cppOptOut65to69"].every((key) => typeof payroll[key] === "boolean")
    ) {
      errors.push(`${label} payroll must be an object with exactly the boolean flags cpp, ei, cppOptOut65to69.`);
    }
  }
  if (value.withdrawalStrategy !== undefined && !isEnum(value.withdrawalStrategy, WITHDRAWAL_STRATEGIES)) {
    errors.push(`${label} withdrawalStrategy must be manual or tax-minimizing.`);
  }
  return errors;
}

function isAssetMix(value: unknown, label: string, errors: string[]): boolean {
  if (!isRecord(value)) {
    errors.push(`${label} assetMix must be an object with equity/bond/cash numbers.`);
    return false;
  }
  let ok = true;
  for (const key of ["equity", "bond", "cash"] as const) {
    const share = value[key];
    if (!isFiniteNumber(share) || share < 0 || share > 1) {
      errors.push(`${label} assetMix.${key} must be a number between 0 and 1.`);
      ok = false;
    }
  }
  if (ok) {
    const total = (value.equity as number) + (value.bond as number) + (value.cash as number);
    if (Math.abs(total - 1) > 1e-6) {
      errors.push(`${label} assetMix shares must total 100% (got ${Math.round(total * 100)}%).`);
      ok = false;
    }
  }
  return ok;
}

// --- engine plan shape (strict structural pass BEFORE engine semantics) ---

export interface PlanShapeCheck {
  plan: Plan;
  errors: string[];
}

// --- CPP/OAS tutorial inputs (plan.benefitEstimates) ---

const HISTORY_ENTRY_MODES = ["paste", "quick", "table"] as const;
const MIN_YEAR = 1900;
const MAX_YEAR = 2200;
const MAX_HISTORY_YEARS = 200;
/** Earliest CPP birth year whose age-60 claim still falls in the contributory period (starts 1966). */
const MIN_CPP_BIRTH_YEAR = 1906;
/** Engine's lowest valid `futureEarnings.untilAge` (CPP contributions start at 18). */
const MIN_UNTIL_AGE = 18;

function isIntegerIn(value: unknown, min: number, max: number): value is number {
  return isInteger(value) && value >= min && value <= max;
}
function isNumberIn(value: unknown, min: number, max: number): value is number {
  return isFiniteNumber(value) && value >= min && value <= max;
}

function validateCppInput(input: unknown, label: string, errors: string[]): void {
  if (!isRecord(input)) {
    errors.push(`${label} input must be an object.`);
    return;
  }
  if (!isIntegerIn(input.birthYear, MIN_CPP_BIRTH_YEAR, MAX_YEAR))
    errors.push(`${label} birthYear must be a whole calendar year from ${MIN_CPP_BIRTH_YEAR}.`);
  if (!isIntegerIn(input.startAge, 60, 70)) errors.push(`${label} startAge must be a whole number from 60 to 70.`);
  if (!isNumberIn(input.wageGrowth, -0.5, 0.5))
    errors.push(`${label} wageGrowth must be a number between -0.5 and 0.5.`);
  if (!Array.isArray(input.history) || input.history.length > MAX_HISTORY_YEARS) {
    errors.push(`${label} history must be a list of at most ${MAX_HISTORY_YEARS} years.`);
  } else {
    const seen = new Set<number>();
    const maxYear = new Date().getFullYear();
    // Index loop, not forEach: forEach skips sparse-array holes, which JSON turns into null on reload.
    for (let i = 0; i < input.history.length; i++) {
      const entry: unknown = input.history[i];
      const row = `${label} history entry ${i + 1}`;
      if (!isRecord(entry)) {
        errors.push(`${row} is not an object.`);
        continue;
      }
      if (!isIntegerIn(entry.year, 1966, maxYear)) {
        errors.push(`${row} year must be a whole year from 1966 to ${maxYear}.`);
      } else if (seen.has(entry.year)) errors.push(`${row} repeats the year ${entry.year}.`);
      else seen.add(entry.year);
      // Negative values are allowed: the estimator clamps them to zero and reports a note.
      if (!isFiniteNumber(entry.pensionableEarnings)) {
        errors.push(`${row} pensionableEarnings must be a number.`);
      }
    }
  }
  const future = input.futureEarnings;
  if (!isRecord(future)) {
    errors.push(`${label} futureEarnings must be an object.`);
  } else {
    if (!isIntegerIn(future.untilAge, MIN_UNTIL_AGE, 120))
      errors.push(`${label} futureEarnings.untilAge must be a whole age from ${MIN_UNTIL_AGE} to 120.`);
    const kind = futureEarningsKind(future);
    if (kind === null) {
      errors.push(`${label} futureEarnings needs exactly one finite number: ratioOfYmpe or annual.`);
    } else if (kind === "ratio" && !isNumberIn(future.ratioOfYmpe, 0, 10)) {
      errors.push(`${label} futureEarnings.ratioOfYmpe must be a number between 0 and 10.`);
    } else if (kind === "annual" && (!isFiniteNumber(future.annual) || future.annual < 0)) {
      errors.push(`${label} futureEarnings.annual must be a non-negative number.`);
    }
  }
  if (input.childRearing !== undefined) {
    if (!Array.isArray(input.childRearing) || input.childRearing.length > 20) {
      errors.push(`${label} childRearing must be a list of at most 20 children.`);
    } else {
      for (let i = 0; i < input.childRearing.length; i++) {
        const child: unknown = input.childRearing[i];
        if (!isRecord(child) || !isIntegerIn(child.childBirthYear, MIN_YEAR, MAX_YEAR)) {
          errors.push(`${label} childRearing entry ${i + 1} needs a whole childBirthYear.`);
        }
      }
    }
  }
}

function validateOasInput(input: unknown, label: string, errors: string[]): void {
  if (!isRecord(input)) {
    errors.push(`${label} input must be an object.`);
    return;
  }
  if (!isIntegerIn(input.birthYear, MIN_YEAR, MAX_YEAR))
    errors.push(`${label} birthYear must be a whole calendar year.`);
  if (!isIntegerIn(input.startAge, 65, 70)) errors.push(`${label} startAge must be a whole number from 65 to 70.`);
  if (!isNumberIn(input.residenceYearsAt65, 0, 70)) {
    errors.push(`${label} residenceYearsAt65 must be a number between 0 and 70.`);
  }
  if (typeof input.livingInCanada !== "boolean") errors.push(`${label} livingInCanada must be true or false.`);
  if (!isNumberIn(input.cpi, -0.5, 0.5)) errors.push(`${label} cpi must be a number between -0.5 and 0.5.`);
}

function validateBenefitEstimates(value: unknown): string[] {
  if (value === undefined) return [];
  if (!isRecord(value)) return ['Plan "benefitEstimates" must be an object.'];
  const errors: string[] = [];
  for (const key of ["cpp", "oas"] as const) {
    const entry = value[key];
    if (entry === undefined) continue;
    const label = `Plan benefitEstimates.${key}`;
    if (!isRecord(entry)) {
      errors.push(`${label} must be an object.`);
      continue;
    }
    // Preserve stale links on import so the tutorial can fall back to another target.
    if (entry.incomeId !== undefined && !isNonEmptyString(entry.incomeId)) {
      errors.push(`${label} incomeId must be a non-empty string when present.`);
    }
    if (key === "oas") {
      validateOasInput(entry.input, label, errors);
      continue;
    }
    validateCppInput(entry.input, label, errors);
    if (entry.historyEntryMode !== undefined && !isEnum(entry.historyEntryMode, HISTORY_ENTRY_MODES)) {
      errors.push(`${label} historyEntryMode must be one of ${HISTORY_ENTRY_MODES.join(", ")}.`);
    }
    if (entry.annualAsOfYear !== undefined && !isIntegerIn(entry.annualAsOfYear, 1966, MAX_YEAR)) {
      errors.push(`${label} annualAsOfYear must be a whole year from 1966 to ${MAX_YEAR}.`);
    }
    if (entry.quick !== undefined) {
      const quick = entry.quick;
      if (!isRecord(quick) || !isIntegerIn(quick.startAge, 10, 100) || !isNumberIn(quick.ratioOfYmpe, 0, 10)) {
        errors.push(`${label} quick needs a whole startAge and a ratioOfYmpe between 0 and 10.`);
      }
    }
  }
  return errors;
}

/**
 * Verifies a JSON value IS an engine `Plan` (shape), then runs the engine's own
 * `validatePlan` for full error reporting in one pass. Returns every error found.
 */
export function validatePlanShape(value: unknown): string[] {
  if (!isRecord(value)) return ["The plan entry is missing or not an object."];
  if (!isRecord(value.profile)) return ["The plan is missing its profile section."];
  const errors: string[] = [];
  for (const [section, expected] of [
    ["accounts", ["id", "type", "balance"]],
    ["assets", ["id", "kind", "value", "appreciationRate"]],
    ["debts", ["id", "kind", "rate", "termYears", "amortizationYears", "balance", "monthlyPayment"]],
    ["incomes", ["id", "kind", "annualAmount", "startAge", "raiseRate"]],
    ["expenses", ["id", "annualAmount", "startAge", "inflationRate"]],
    ["savingsPolicy", ["id", "priority", "target"]],
  ] as const) {
    const list = value[section];
    if (list === undefined) {
      errors.push(`Plan section "${section}" is required (use an empty list).`);
      continue;
    }
    if (!Array.isArray(list)) {
      errors.push(`Plan section "${section}" must be a list.`);
      continue;
    }
    const firstIndexById = new Map<string, number>();
    list.forEach((item, i) => {
      const label = `Plan section "${section}" entry ${i + 1}`;
      if (isRecord(item) && isNonEmptyString(item.id)) {
        const first = firstIndexById.get(item.id);
        if (first === undefined) firstIndexById.set(item.id, i + 1);
        else {
          errors.push(
            `Plan section "${section}" entries ${first} and ${i + 1} share the id "${item.id}"; each entry needs a unique id.`,
          );
        }
      }
      if (!isRecord(item)) {
        errors.push(`${label} is not an object.`);
        return;
      }
      for (const field of expected) {
        if (item[field] === undefined) {
          errors.push(`${label} is missing the field "${field}".`);
        }
      }
      if (!isNonEmptyString(item.id)) errors.push(`${label} needs a non-empty id.`);
      for (const field of ["startAge", "endAge", "untilAge"] as const) {
        if (item[field] !== undefined && (!isInteger(item[field]) || item[field] <= 0)) {
          errors.push(`${label} ${field} must be a positive whole number of years.`);
        }
      }
      switch (section) {
        case "accounts": {
          if (item.type !== undefined && !isEnum(item.type, ACCOUNT_TYPES)) {
            errors.push(
              `${label} account type "${String(item.type)}" is not supported ` + `(use ${ACCOUNT_TYPES.join(", ")}).`,
            );
          }
          if (item.name !== undefined && item.name !== "" && !isNonEmptyString(item.name)) {
            errors.push(`${label} needs a non-empty name.`);
          }
          if (item.type === "cash") {
            if (item.assetMix !== undefined) errors.push(`${label} cash accounts do not use an assetMix.`);
            if (item.bookValue !== undefined) errors.push(`${label} cash accounts do not use a bookValue.`);
            if (item.interestRate !== undefined && !isFiniteNumber(item.interestRate)) {
              errors.push(`${label} interestRate must be a finite number when present.`);
            }
          } else {
            isAssetMix(item.assetMix, label, errors);
            if (item.interestRate !== undefined)
              errors.push(`${label} interestRate is supported only for cash accounts.`);
          }
          if (item.balance !== undefined && !isFiniteNumber(item.balance)) {
            errors.push(`${label} balance must be a finite number.`);
          }
          if (item.rrifConversionAge !== undefined) {
            if (item.type !== "rrsp") {
              errors.push(`${label} rrifConversionAge is supported only for RRSP accounts.`);
            } else if (!isIntegerIn(item.rrifConversionAge, 55, 71)) {
              errors.push(`${label} rrifConversionAge must be a whole number from 55 to 71.`);
            }
          }
          if (item.bookValue !== undefined && (!isFiniteNumber(item.bookValue) || item.bookValue < 0)) {
            errors.push(`${label} bookValue must be a non-negative finite number.`);
          }
          if (item.depositPriority !== undefined || item.annualDepositLimit !== undefined) {
            errors.push(`${label} uses retired savings deposit settings. Import it as a schema v1 plan to migrate it.`);
          }
          break;
        }
        case "assets": {
          if (item.kind !== undefined && !isEnum(item.kind, ASSET_KINDS)) {
            errors.push(
              `${label} asset kind "${String(item.kind)}" is not supported ` + `(use ${ASSET_KINDS.join(", ")}).`,
            );
          }
          if (item.name !== undefined && item.name !== "" && !isNonEmptyString(item.name)) {
            errors.push(`${label} needs a non-empty name.`);
          }
          if (item.value !== undefined && !isFiniteNumber(item.value)) {
            errors.push(`${label} value must be a finite number.`);
          }
          if (item.appreciationRate !== undefined && !isFiniteNumber(item.appreciationRate)) {
            errors.push(`${label} appreciationRate must be a finite number.`);
          }
          if (item.sellEvent !== undefined) {
            if (!isRecord(item.sellEvent)) {
              errors.push(`${label} sellEvent must be an object.`);
            } else {
              if (!isInteger(item.sellEvent.age) || item.sellEvent.age <= 0) {
                errors.push(`${label} sellEvent.age must be a whole number of years.`);
              }
              if (
                !isFiniteNumber(item.sellEvent.costsPct) ||
                item.sellEvent.costsPct < 0 ||
                item.sellEvent.costsPct > 1
              ) {
                errors.push(`${label} sellEvent.costsPct must be a non-negative number.`);
              }
            }
          }
          break;
        }
        case "debts": {
          if (item.kind !== undefined && !isEnum(item.kind, DEBT_KINDS)) {
            errors.push(
              `${label} debt kind "${String(item.kind)}" is not supported ` + `(use ${DEBT_KINDS.join(", ")}).`,
            );
          }
          if (item.rate !== undefined && (!isFiniteNumber(item.rate) || (item.rate as number) < 0)) {
            errors.push(`${label} rate must be a non-negative number.`);
          }
          for (const years of ["termYears", "amortizationYears"] as const) {
            if (item[years] !== undefined && (!isInteger(item[years]) || (item[years] as number) <= 0)) {
              errors.push(`${label} ${years} must be a whole number of years.`);
            }
          }
          if (item.balance !== undefined && !isFiniteNumber(item.balance)) {
            errors.push(`${label} balance must be a finite number.`);
          }
          if (item.monthlyPayment !== undefined && !isFiniteNumber(item.monthlyPayment)) {
            errors.push(`${label} monthlyPayment must be a finite number.`);
          }
          if (
            item.paymentFrequency !== undefined &&
            !isEnum(item.paymentFrequency, ["monthly", "biweekly", "weekly"] as const)
          ) {
            errors.push(
              `${label} paymentFrequency "${String(item.paymentFrequency)}" is not supported ` +
                `(use monthly, biweekly, or weekly).`,
            );
          }
          break;
        }
        case "incomes": {
          if (item.kind !== undefined && !isEnum(item.kind, INCOME_KINDS)) {
            errors.push(
              `${label} income kind "${String(item.kind)}" is not supported ` + `(use ${INCOME_KINDS.join(", ")}).`,
            );
          }
          if (item.name !== undefined && item.name !== "" && !isNonEmptyString(item.name)) {
            errors.push(`${label} needs a non-empty name.`);
          }
          if (item.annualAmount !== undefined && !isFiniteNumber(item.annualAmount)) {
            errors.push(`${label} annualAmount must be a finite number.`);
          }
          if (item.startAge !== undefined && !isInteger(item.startAge)) {
            errors.push(`${label} startAge must be a whole number of years.`);
          }
          if (item.endAge !== undefined && !isInteger(item.endAge)) {
            errors.push(`${label} endAge must be a whole number of years.`);
          }
          if (item.raiseRate !== undefined && !isFiniteNumber(item.raiseRate)) {
            errors.push(`${label} raiseRate must be a finite number.`);
          }
          if (item.assumeFullRrspContribution !== undefined && typeof item.assumeFullRrspContribution !== "boolean") {
            errors.push(`${label} assumeFullRrspContribution must be true or false.`);
          }
          if (item.employerContributionRate !== undefined || item.employerContributionAnnualCap !== undefined) {
            errors.push(`${label} uses previous employer RRSP settings. Import it as a schema v1 plan to migrate it.`);
          }
          const setup = item.employmentContribution;
          if (
            setup !== undefined &&
            (!isRecord(setup) ||
              !(setup.accountId === null || isNonEmptyString(setup.accountId)) ||
              !isRecord(setup.personal) ||
              !isFiniteNumber(setup.personal.value) ||
              !isRecord(setup.company) ||
              !isFiniteNumber(setup.company.value) ||
              (setup.recovery !== undefined &&
                (!isRecord(setup.recovery) ||
                  !isFiniteNumber(setup.recovery.previousSalaryRate) ||
                  !isFiniteNumber(setup.recovery.previousAnnualCap))))
          ) {
            errors.push(`${label} has an invalid employment RRSP contribution setup.`);
          }
          break;
        }
        case "expenses": {
          if (item.name !== undefined && item.name !== "" && !isNonEmptyString(item.name)) {
            errors.push(`${label} needs a non-empty name.`);
          }
          if (item.annualAmount !== undefined && !isFiniteNumber(item.annualAmount)) {
            errors.push(`${label} annualAmount must be a finite number.`);
          }
          if (item.startAge !== undefined && !isInteger(item.startAge)) {
            errors.push(`${label} startAge must be a whole number of years.`);
          }
          if (item.inflationRate !== undefined && !isFiniteNumber(item.inflationRate)) {
            errors.push(`${label} inflationRate must be a finite number.`);
          }
          break;
        }
        case "savingsPolicy": {
          if (item.target !== undefined && !isEnum(item.target, SAVINGS_TARGETS)) {
            errors.push(
              `${label} savings target "${String(item.target)}" is not supported ` +
                `(use ${SAVINGS_TARGETS.join(", ")}).`,
            );
          }
          if (item.priority !== undefined && !isFiniteNumber(item.priority)) {
            errors.push(`${label} priority must be a finite number.`);
          }
          if (
            item.matchRate !== undefined &&
            (!isFiniteNumber(item.matchRate) || item.matchRate < 0 || item.matchRate > 1)
          ) {
            errors.push(`${label} matchRate must be a finite number between 0 and 1.`);
          }
          if (item.perYearCap !== undefined && !isFiniteNumber(item.perYearCap)) {
            errors.push(`${label} perYearCap must be a finite number.`);
          }
          if (item.untilAge !== undefined && !isInteger(item.untilAge)) {
            errors.push(`${label} untilAge must be a whole number of years.`);
          }
          if (item.accountId !== undefined && !isNonEmptyString(item.accountId)) {
            errors.push(`${label} accountId must be a non-empty string when set.`);
          }
          break;
        }
      }
    });
  }
  if (
    value.rrspDeductionLimit !== undefined &&
    (!isFiniteNumber(value.rrspDeductionLimit) || value.rrspDeductionLimit < 0)
  ) {
    errors.push('Plan "rrspDeductionLimit" must be a non-negative finite number when present.');
  }
  // Versioned field provenance: this schema version ships with the remediated engine
  // types (profile keys, optional bookValue etc.). Unknown/missing profile fields are
  // surfaced rather than silently coerced.
  const { profile } = value;
  if (!isInteger(profile.birthYear)) {
    errors.push('Plan profile "birthYear" must be a whole calendar year.');
  }
  if (!isInteger(profile.currentAge)) {
    errors.push('Plan profile "currentAge" must be a whole number of years.');
  }
  if (!isInteger(profile.endAge)) {
    errors.push('Plan profile "endAge" must be a whole number of years.');
  }
  if (isInteger(profile.endAge) && profile.endAge > MAX_END_AGE) {
    errors.push(`Plan profile "endAge" must be at most ${MAX_END_AGE}.`);
  }
  if (!isEnum(profile.province, SUPPORTED_PROVINCES)) {
    errors.push(
      `Plan profile province "${String(profile.province)}" is not supported by this ` +
        `version (use ${SUPPORTED_PROVINCES.join(", ")}) — the shipped tax tables are Ontario-only.`,
    );
  }
  errors.push(...validateBenefitEstimates(value.benefitEstimates));
  if (errors.length > 0) return errors;

  // Engine semantic validation — NEVER let it throw on weird-but-shaped input.
  try {
    errors.push(...validatePlan(value as unknown as Plan));
  } catch (error) {
    errors.push(
      `The plan could not be validated internally (${error instanceof Error ? error.message : "unknown error"}).`,
    );
  }
  return errors;
}

// --- plan meta / scenario delta / workspace ---

export function validatePlanMeta(value: unknown): string[] {
  if (!isRecord(value)) return ["The plan metadata entry is missing or not an object."];
  const errors: string[] = [];
  if (!isNonEmptyString(value.id)) errors.push("Plan metadata needs a non-empty id.");
  if (!isNonEmptyString(value.name)) errors.push("Plan metadata needs a non-empty name.");
  if (!isIsoDateString(value.updatedAt)) {
    errors.push("Plan metadata needs a valid updatedAt timestamp.");
  }
  return errors;
}

export function validateScenarioDelta(value: unknown): string[] {
  if (!isRecord(value)) return ["A scenario entry is missing or not an object."];
  const errors: string[] = [];
  errors.push(...validateScenarioOptions(value, "Scenario"));
  if (!isNonEmptyString(value.id)) errors.push(`Scenario needs a non-empty id.`);
  if (!isNonEmptyString(value.name)) errors.push(`Scenario needs a non-empty name.`);
  if (!isNonEmptyString(value.basePlanId)) {
    errors.push(`Scenario needs a basePlanId naming the plan it adjusts.`);
  }
  if (!isEnum(value.simMode, ["deterministic", "montecarlo", "historical"] as const)) {
    errors.push(`Scenario simMode "${String(value.simMode)}" is not supported.`);
  } else if (value.simMode === "montecarlo" && value.mcConfig === undefined) {
    errors.push("Monte Carlo scenarios require mcConfig.");
  } else if (value.simMode === "historical" && value.historicalConfig === undefined) {
    errors.push("Historical scenarios require historicalConfig.");
  }
  if (value.mcConfig !== undefined) {
    if (!isRecord(value.mcConfig)) {
      errors.push(`Scenario mcConfig must be an object when present.`);
    } else {
      const { runs, seed, stdDev } = value.mcConfig;
      if (!isFiniteNumber(runs) || runs < 1 || runs > 10_000 || Math.round(runs) !== runs) {
        errors.push(`Scenario mcConfig.runs must be a whole number from 1 to 10,000.`);
      }
      if (!isInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
        errors.push(`Scenario mcConfig.seed must be an unsigned 32-bit integer.`);
      }
      if (
        !isRecord(stdDev) ||
        !["equity", "bond", "cash"].every((k) => {
          const value = (stdDev as Record<string, unknown>)[k];
          return isFiniteNumber(value) && value >= 0 && value <= 1;
        })
      ) {
        errors.push(`Scenario mcConfig.stdDev needs finite equity/bond/cash deviations from 0 to 1.`);
      }
    }
  }
  if (value.historicalConfig !== undefined) {
    if (
      !isRecord(value.historicalConfig) ||
      !isInteger(value.historicalConfig.startYear) ||
      value.historicalConfig.startYear < HISTORICAL_DATASET.coverageStart ||
      value.historicalConfig.startYear > HISTORICAL_DATASET.coverageEnd
    ) {
      errors.push(
        `Scenario historicalConfig.startYear must be a whole year from ${HISTORICAL_DATASET.coverageStart} through ${HISTORICAL_DATASET.coverageEnd}.`,
      );
    }
  }
  if (value.overrides === undefined) {
    errors.push(`Scenario needs the "overrides" object (use {} when nothing is overridden).`);
  } else if (!isRecord(value.overrides)) {
    errors.push(`Scenario overrides must be an object.`);
  } else {
    const o = value.overrides;
    if (o.retirementAge !== undefined && (!isInteger(o.retirementAge) || o.retirementAge <= 0)) {
      errors.push(`Scenario override retirementAge must be a positive number.`);
    }
    if (o.returnAssumptions !== undefined) {
      if (
        !isRecord(o.returnAssumptions) ||
        !["equity", "bond", "cash"].every((k) => isFiniteNumber((o.returnAssumptions as Record<string, unknown>)[k]))
      ) {
        errors.push(`Scenario override returnAssumptions needs finite equity/bond/cash numbers.`);
      }
    }
    if (o.withdrawalOrder !== undefined) {
      const order = o.withdrawalOrder;
      if (!Array.isArray(order) || (order.length !== 3 && order.length !== 4)) {
        errors.push(
          `Scenario override withdrawalOrder must list the three investment account types and may include cash once.`,
        );
      } else if (new Set(order).size !== order.length) {
        errors.push(`Scenario override withdrawalOrder cannot repeat an account type.`);
      } else if (
        !order.every((v) => v === "tfsa" || v === "rrsp" || v === "nonreg" || v === "cash") ||
        !["tfsa", "rrsp", "nonreg"].every((type) => order.includes(type))
      ) {
        errors.push(`Scenario override withdrawalOrder must include tfsa, rrsp, and nonreg, with optional cash.`);
      }
    }
  }
  return errors;
}

/** Workspace = the live editing state (meta nullable; plan always present). */
export function validateWorkspace(value: unknown): string[] {
  if (!isRecord(value)) return ["The workspace entry is missing or not an object."];
  const errors: string[] = [];
  if (value.meta !== null && value.meta !== undefined) {
    errors.push(...validatePlanMeta(value.meta).map((e) => `Workspace meta: ${e}`));
  }
  if (value.meta === undefined) {
    errors.push("Workspace meta must be an object or null (undefined is not valid).");
  }
  if (value.hiddenProjectionColumns !== undefined) {
    const hidden = value.hiddenProjectionColumns;
    if (!Array.isArray(hidden) || !hidden.every((id) => isNonEmptyString(id))) {
      errors.push("Workspace hiddenProjectionColumns must be a list of column identifiers when present.");
    }
  }
  if (value.hiddenProjectionCharts !== undefined) {
    const hidden = value.hiddenProjectionCharts;
    if (!Array.isArray(hidden) || !hidden.every((id) => isNonEmptyString(id))) {
      errors.push("Workspace hiddenProjectionCharts must be a list of chart identifiers when present.");
    }
  }
  if (value.projectionScenarioId !== undefined && !isString(value.projectionScenarioId)) {
    errors.push("Workspace projectionScenarioId must be a scenario id when present.");
  }
  if (value.projectionRunSummaryCollapsed !== undefined && typeof value.projectionRunSummaryCollapsed !== "boolean") {
    errors.push("Workspace projectionRunSummaryCollapsed must be a boolean when present.");
  }
  errors.push(...validateProjectionPreferences(value, "Workspace"));
  if (value.baseScenario !== undefined) errors.push(...validateBaseScenario(value.baseScenario));
  errors.push(...validatePlanShape(value.plan).map((e) => `Workspace plan: ${e}`));
  if (!Array.isArray(value.scenarios)) {
    errors.push("Workspace scenarios must be a list.");
  } else {
    value.scenarios.forEach((s, i) => {
      validateScenarioDelta(s).forEach((e) => errors.push(`Scenario ${i + 1}: ${e}`));
    });
    errors.push(...duplicateScenarioIds(value.scenarios, "Workspace"));
  }
  return errors;
}

function duplicateScenarioIds(scenarios: unknown[], label: string): string[] {
  const seen = new Map<string, number>();
  const errors: string[] = [];
  scenarios.forEach((s, i) => {
    if (!isRecord(s) || !isNonEmptyString(s.id)) return;
    const first = seen.get(s.id);
    if (first === undefined) seen.set(s.id, i + 1);
    else
      errors.push(`${label} scenarios ${first} and ${i + 1} share the id "${s.id}"; each scenario needs a unique id.`);
  });
  return errors;
}

/** PlanFile = the exported/imported JSON envelope (schemaVersion + plans[] + scenarios). */
export function validatePlanFile(value: unknown): string[] {
  if (!isRecord(value)) return ["The file content is not a JSON object."];
  if (!isFiniteNumber(value.schemaVersion)) {
    return ['The file is missing its "schemaVersion" number.'];
  }
  if (!Array.isArray(value.plans)) return ['The file is missing its "plans" list.'];
  if (!Array.isArray(value.scenarios)) return ['The file is missing its "scenarios" list.'];
  const errors: string[] = [];
  if (value.baseScenario !== undefined) errors.push(...validateBaseScenario(value.baseScenario));
  if (value.hiddenProjectionColumns !== undefined) {
    const hidden = value.hiddenProjectionColumns;
    if (!Array.isArray(hidden) || !hidden.every((id) => isNonEmptyString(id))) {
      errors.push(`File hiddenProjectionColumns must be a list of column identifiers when present.`);
    }
  }
  if (value.hiddenProjectionCharts !== undefined) {
    const hidden = value.hiddenProjectionCharts;
    if (!Array.isArray(hidden) || !hidden.every((id) => isNonEmptyString(id))) {
      errors.push(`File hiddenProjectionCharts must be a list of chart identifiers when present.`);
    }
  }
  if (value.projectionScenarioId !== undefined && !isString(value.projectionScenarioId)) {
    errors.push("File projectionScenarioId must be a scenario id when present.");
  }
  if (value.projectionRunSummaryCollapsed !== undefined && typeof value.projectionRunSummaryCollapsed !== "boolean") {
    errors.push("File projectionRunSummaryCollapsed must be a boolean when present.");
  }
  errors.push(...validateProjectionPreferences(value, "File"));
  value.plans.forEach((p, i) => {
    if (!isRecord(p) || p.meta === undefined || p.plan === undefined) {
      errors.push(`File plan entry ${i + 1} needs both "meta" and "plan".`);
      return;
    }
    validatePlanMeta(p.meta).forEach((e) => errors.push(`File plan ${i + 1} meta: ${e}`));
    validatePlanShape(p.plan).forEach((e) => errors.push(`File plan ${i + 1}: ${e}`));
  });
  value.scenarios.forEach((s, i) => {
    validateScenarioDelta(s).forEach((e) => errors.push(`File scenario ${i + 1}: ${e}`));
  });
  errors.push(...duplicateScenarioIds(value.scenarios, "File"));
  return errors;
}

export function validateBaseScenario(value: unknown): string[] {
  if (!isRecord(value)) return ["Working scenario settings must be an object."];
  const errors = validateScenarioDelta({
    id: "settings",
    name: "settings",
    basePlanId: "settings",
    simMode: value.simMode ?? "deterministic",
    mcConfig: value.mcConfig,
    historicalConfig: value.historicalConfig,
    benefits: value.benefits,
    payroll: value.payroll,
    withdrawalStrategy: value.withdrawalStrategy,
    overrides: value,
  });
  for (const key of ["retirementAge", "returnAssumptions", "withdrawalOrder"]) {
    if (value[key] === undefined) errors.push(`Working scenario settings require ${key}.`);
  }
  return errors;
}
