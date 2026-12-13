// Core domain types for the RetirePlan simulation engine.
// These names/fields are the contract every later module depends on — change with care.
import type { CppEstimateInput } from "./benefits/cppEstimate";
import type { OasEstimateInput } from "./benefits/oasEstimate";

export type AccountType = "cash" | "tfsa" | "rrsp" | "nonreg";

export interface AccountPlan {
  id: string;
  /** Optional display name; falls back to the account type in the UI. */
  name?: string;
  type: AccountType;
  balance: number;
  /** Current adjusted cost base for non-registered holdings; omitted defaults to market value. */
  bookValue?: number;
  /** Annual investment mix for tfsa/rrsp/nonreg accounts; cash accounts omit it (no market exposure). */
  assetMix?: { equity: number; bond: number; cash: number };
  /** Fixed nominal annual interest for cash accounts only; omitted defaults to 0%. */
  interestRate?: number;
  /** RRSP converts at the end of this age; missing values use the CRA default age 71. */
  rrifConversionAge?: number;
}

export interface AssetPlan {
  id: string;
  kind: "primary-home" | "other";
  /** Optional display name. */
  name?: string;
  value: number;
  appreciationRate: number;
  sellEvent?: { age: number; costsPct: number };
}

export type PaymentFrequency = "monthly" | "biweekly" | "weekly";

export interface DebtPlan {
  id: string;
  kind: "mortgage";
  rate: number;
  termYears: number;
  amortizationYears: number;
  balance: number;
  /** Payment amount per period; the period length is set by paymentFrequency. */
  monthlyPayment: number;
  /** Payments per year: monthly (12, default), biweekly (26), weekly (52). */
  paymentFrequency?: PaymentFrequency;
}

export interface EmploymentContribution {
  /** A null destination lets an imported setup be repaired in the Income editor. */
  accountId: string | null;
  personal: { mode: "fixed" | "salary-percent"; value: number };
  company: { mode: "fixed" | "salary-percent" | "match"; value: number };
  /** Retained only when migrating a previously configured capped salary percentage. */
  recovery?: { previousSalaryRate: number; previousAnnualCap: number };
}

export interface IncomePlan {
  id: string;
  kind: "employment" | "cpp" | "oas" | "other" | "tax-refund";
  /** Optional display name. */
  name?: string;
  annualAmount: number;
  startAge: number;
  endAge?: number;
  /** Employment only. When true, pay ends before the resolved retirement age. */
  endAtRetirement?: boolean;
  raiseRate: number;
  /**
   * Optional annual bonus as a FRACTION of the raised annual base (10% = 0.1);
   * employment income only. Absent or 0 means no bonus (legacy plans).
   * The bonus is paid the same year as the raised base — no separate payout date.
   */
  bonusRate?: number;
  employmentContribution?: EmploymentContribution;
  /**
   * Tax refund only. When true, the refund is calculated each year as the tax saved by
   * deducting the year's available RRSP room (the entered opening limit in the first year, then 18%
   * of the prior year's earned income capped by the annual limit) beyond every RRSP deposit already
   * deducted. Applies in employment years up to age 71 while some RRSP account is unconverted (or none exists). `annualAmount` and
   * `raiseRate` are then ignored. Absent or false uses the fixed annual amount.
   */
  assumeFullRrspContribution?: boolean;
}

export interface ExpensePlan {
  id: string;
  /** Optional display name. */
  name?: string;
  annualAmount: number;
  startAge: number;
  endAge?: number;
  inflationRate: number;
}

export type SavingsTarget = "rrsp-match" | "rrsp" | "tfsa" | "nonreg" | "cash" | "mortgage-prepay";

export interface SavingsPolicyStep {
  id: string;
  priority: number;
  target: SavingsTarget;
  perYearCap?: number;
  untilAge?: number;
  matchRate?: number;
  /**
   * Optional destination account. Absent: the deposit is spread across every account of the
   * target's type (by balance). Present: the whole step lands in this account, which must be
   * a unique account of the target's type (an unconverted RRSP for rrsp/rrsp-match); otherwise
   * the step is skipped that year. Not allowed on mortgage-prepay.
   */
  accountId?: string;
}

/**
 * Saved CPP estimator tutorial state. Persisted so the tutorial reopens prefilled;
 * the simulation never reads it (the linked income stream is an ordinary IncomePlan).
 */
export interface CppBenefitEstimate {
  input: CppEstimateInput;
  /**
   * Id of the `cpp` IncomePlan this estimate fills. A link to an income that no longer
   * exists is allowed (never rejected on load); consumers treat it as "create new".
   */
  incomeId?: string;
  /**
   * Calendar year `input.futureEarnings.annual` was entered in (today's dollars of that year).
   * The tutorial re-indexes it to the current year when reopened.
   */
  annualAsOfYear?: number;
  /** Which history-entry step the user used, so the tutorial restores it. */
  historyEntryMode?: "paste" | "quick" | "table";
  /** Raw quick-estimate answers (history is derived from these when mode is "quick"). */
  quick?: { startAge: number; ratioOfYmpe: number };
}

/** Saved OAS estimator tutorial state; same link rules as {@link CppBenefitEstimate}. */
export interface OasBenefitEstimate {
  input: OasEstimateInput;
  incomeId?: string;
}

export interface Plan {
  profile: { birthYear: number; currentAge: number; province: "ON"; endAge: number };
  accounts: AccountPlan[];
  assets: AssetPlan[];
  debts: DebtPlan[];
  incomes: IncomePlan[];
  expenses: ExpensePlan[];
  savingsPolicy: SavingsPolicyStep[];
  /** RRSP deduction limit from the CRA notice of assessment for the first projection year. */
  rrspDeductionLimit?: number;
  /** Optional saved CPP/OAS tutorial inputs. Ignored by the simulation. */
  benefitEstimates?: { cpp?: CppBenefitEstimate; oas?: OasBenefitEstimate };
}

export interface ReturnSeries {
  years: { age: number; equity: number; bond: number; cash: number }[];
}

/** Benefit receipt toggles; absent means every configured benefit is received (legacy). */
export interface BenefitSettings {
  cpp: boolean;
  oas: boolean;
  gis: boolean;
}

/** Employee payroll deductions. Absent settings leave both programs off. */
export interface PayrollSettings {
  cpp: boolean;
  ei: boolean;
  cppOptOut65to69: boolean;
}

export type WithdrawalStrategy = "manual" | "tax-minimizing";

export interface Scenario {
  id: string;
  name: string;
  simMode: "deterministic" | "montecarlo" | "historical";
  retirementAge: number;
  returnAssumptions: { equity: number; bond: number; cash: number };
  withdrawalOrder: AccountType[];
  /** Optional benefit receipt toggles; absent = all configured benefits received (legacy). */
  benefits?: BenefitSettings;
  payroll?: PayrollSettings;
  /** Optional withdrawal strategy; absent = manual (the configured withdrawalOrder, legacy). */
  withdrawalStrategy?: WithdrawalStrategy;
  mcConfig?: {
    runs: number;
    stdDev: { equity: number; bond: number; cash: number };
    seed: number;
  };
  historicalConfig?: { startYear: number };
}

export interface YearResult {
  age: number;
  income: { employment: number; cpp: number; oas: number; gis: number; other: number };
  /** Taxable interest credited to named cash accounts this year; optional for legacy runs. Ordinary income, never capital gains. */
  cashInterest?: number;
  /** Non-taxable tax refunds received this year and added to spendable cash; absent when zero. */
  taxRefund?: number;
  /** Proactive tax-strategy RRSP draw executed this year (above the mandatory RRIF minimum); optional for manual/legacy runs. */
  plannedRrspDraw?: number;
  /** Employee payroll amounts in dollars. Optional for stored legacy results. */
  payroll?: {
    cppBase: number;
    cppAdditional: number;
    cpp2: number;
    ei: number;
    /** Gross withholding. The annual cash cost is total minus eiRefund. */
    total: number;
    enhancedCppDeduction: number;
    eiRefund: number;
  };
  taxableIncome: number;
  tax: {
    federal: number;
    provincial: number;
    surtax: number;
    oasClawback: number;
    ontarioHealthPremium?: number;
    ontarioTaxReduction?: number;
    ontarioLift?: number;
    total: number;
    marginalRate: number;
  };
  withdrawals: { tfsa: number; rrsp: number; nonreg: number; cash?: number };
  contributions: { tfsa: number; rrsp: number; nonreg: number; cash?: number };
  savings: { tfsa: number; rrsp: number; nonreg: number; cash?: number; mortgage: number };
  expenses: number;
  /** Actual required minimum included in RRSP withdrawals; absent only in legacy results, zero when no minimum is due. */
  rrifMinimumWithdrawal?: number;
  /** Per-item expense amounts before the annual total is rounded. sourceIndex is the position before filtering by age. */
  expenseBreakdown?: { id: string; name?: string; amount: number; sourceIndex?: number }[];
  /** Run-time account snapshot, including accounts with zero balances and flows. */
  accountBreakdown?: {
    id: string;
    name?: string;
    type: AccountType;
    openingBalance: number;
    closingBalance: number;
    withdrawals: number;
    contributions: number;
    /** Included in contributions. */
    employerRrspMatch?: number;
    /** Personal deposit configured through employment, included in contributions. */
    employmentRrspPersonal?: number;
    /** Company fixed or salary-based amount included in contributions. */
    employerRrspContribution?: number;
    cashInterest?: number;
    /** Sale proceeds deposited directly, separate from contributions. */
    assetSaleDeposit?: number;
  }[];
  /** Modeled plan streams, including employment bonuses. sourceIndex is the position before age and benefit filtering. */
  incomeBreakdown?: { id: string; name?: string; kind: IncomePlan["kind"]; amount: number; sourceIndex?: number }[];
  assetBreakdown?: {
    id: string;
    name?: string;
    kind: AssetPlan["kind"];
    closingBalance: number;
    sale?: { proceeds: number; destination: "idleCash" | "nonreg" };
  }[];
  /** The single mortgage modeled by this run. */
  mortgageBreakdown?: {
    id: string;
    openingBalance: number;
    closingBalance: number;
    /** Total installments due, including any unpaid amount. */
    scheduledPayment: number;
    /** Portion of scheduled installments added back to debt and included in shortfall. */
    unpaidPayment?: number;
    prepayment: number;
  };
  /** Cash routing details captured by the stepper; absent in older stored runs. */
  cashflow?: {
    /** Total installments due before applying the annual funding shortfall. */
    scheduledMortgagePayment: number;
    /** Floating cash outside named accounts, before this year's sales and at year-end. */
    openingIdleCash: number;
    closingIdleCash: number;
    assetSaleToIdleCash: number;
    assetSaleToNonreg: number;
    /** Already included in both income.other and contributions.rrsp. */
    employerRrspMatch: number;
    /** Mortgage balance repaid from primary-home sale proceeds. */
    mortgagePayoffFromSale?: number;
    /** Personal deposit configured through employment, included in contributions.rrsp. */
    employmentRrspPersonal?: number;
    /** Company fixed or salary-based amount included in both income.other and contributions.rrsp. */
    employerRrspContribution?: number;
    /** Requested fixed or salary-based company amount that could not be deposited this year. */
    blockedEmployerRrspContribution?: number;
    /** Already included in contributions.cash and closingIdleCash. */
    cashContributionsToIdleCash: number;
  };
  shortfall: number;
  balances: {
    tfsa: number;
    rrsp: number;
    nonreg: number;
    cash: number;
    home: number;
    debt: number;
    otherAssets?: number;
  };
  /** Per-named-cash-account year-end balances, rounded together for new runs. */
  cashAccounts?: { id: string; name?: string; balance: number }[];
  netWorth: number;
  tfsaRoom: number;
  rrspRoom: number;
  events: string[];
  warnings: string[];
}

export type WithdrawalFillTarget =
  "none" | "federal-bpa" | "federal-bracket-1" | "federal-bracket-2" | "clawback-threshold";

/** Fixed execution rule for proactive RRSP draws above the mandatory RRIF minimum. */
export type PlannedWithdrawals = {
  strategy: "tax-minimizing";
  /** Planning-time deterministic schedule; the rule reproduces it on the known assumptions. */
  byAge: { age: number; netRrspDraw: number }[];
} & (
  | { fillTarget: WithdrawalFillTarget; fillTargetTaxable?: never }
  /** Explicit, fixed-dollar target supplied by a caller. */
  | { fillTargetTaxable: number; fillTarget?: never }
);

/**
 * Planning-time comparison metadata for the tax-minimizing strategy. All figures come
 * from ONE deterministic evaluation under known assumptions — they are a bounded
 * heuristic's candidate comparison, clearly NOT per-path guarantees for stochastic or
 * historical modes (the same fixed policy is then replayed on every run without
 * lookahead).
 */
export interface WithdrawalPlanMetadata {
  strategy: "tax-minimizing";
  /** Fixed description of the planning basis and its non-anticipativity guarantee. */
  planningBasis: string;
  /**
   * Planning feasibility means summary.success plus finite, zero shortfall in every
   * modeled year (including pre-retirement years). Status: optimized = a fully funded
   * candidate was selected; manual-retained = the manual baseline was already fully
   * funded and no fully funded candidate strictly lowered its tax; no-feasible-policy
   * = manual was not fully funded and no candidate was fully funded, so manual is retained.
   * A selected fully funded candidate may cost more tax
   * than a failed manual baseline; the comparison fields disclose that.
   */
  status: "optimized" | "manual-retained" | "no-feasible-policy";
  /** Executed plan: ages with a planned proactive net RRSP draw. */
  plannedWithdrawals: { age: number; netRrspDraw: number }[];
  comparison: {
    manualTotalTax: number;
    optimizedTotalTax: number;
    manualFinalNetWorth: number;
    optimizedFinalNetWorth: number;
    /** Planner full-funding result: retirement success and no shortfall in any modeled year. */
    manualSuccess: boolean;
    /** Planner full-funding result: retirement success and no shortfall in any modeled year. */
    optimizedSuccess: boolean;
    manualGisTotal: number;
    optimizedGisTotal: number;
    /** Fixed selection-rule disclosure (feasibility-first, tax tiebreak, heuristic). */
    selectionRule: string;
  };
}

export interface SimulationResult {
  years: YearResult[];
  summary: { success: boolean; failureAge?: number; finalNetWorth: number; worstShortfallAge?: number };
  /** Present only when the tax-minimizing strategy produced and executed a plan. */
  withdrawalPlan?: WithdrawalPlanMetadata;
}

/** Largest supported projection end age; bounds the per-year return arrays every runner allocates. */
export const MAX_END_AGE = 120;

function isCentAmount(value: number): boolean {
  const cents = Math.round(value * 100);
  return value >= 0 && Number.isSafeInteger(cents) && cents / 100 === value;
}

/**
 * Validates a plan and returns plain-language error messages.
 * An empty array means the plan is valid.
 */
export function validatePlan(plan: Plan): string[] {
  const errors: string[] = [];
  const { profile } = plan;

  // Non-positive ages / years in the profile.
  if (profile.birthYear <= 0) {
    errors.push(`profile.birthYear must be a positive year (got ${profile.birthYear}).`);
  }
  if (profile.currentAge <= 0) {
    errors.push(`profile.currentAge must be a positive age (got ${profile.currentAge}).`);
  }
  if (profile.endAge <= 0) {
    errors.push(`profile.endAge must be a positive age (got ${profile.endAge}).`);
  }
  if (Number.isFinite(profile.endAge) && profile.endAge > MAX_END_AGE) {
    errors.push(`profile.endAge (${profile.endAge}) must be at most ${MAX_END_AGE}.`);
  }
  // Projection horizon must extend beyond the current age.
  if (profile.endAge <= profile.currentAge) {
    errors.push(`profile.endAge (${profile.endAge}) must be greater than profile.currentAge (${profile.currentAge}).`);
  }

  const mortgages = plan.debts.filter((debt) => debt.kind === "mortgage");
  if (mortgages.length > 1) {
    errors.push(
      `The plan has ${mortgages.length} mortgages but only one is supported; combine them or remove all but one.`,
    );
  }

  for (const account of plan.accounts) {
    if (
      account.rrifConversionAge !== undefined &&
      (account.type !== "rrsp" ||
        !Number.isInteger(account.rrifConversionAge) ||
        account.rrifConversionAge < 55 ||
        account.rrifConversionAge > 71)
    ) {
      errors.push(
        `Account "${account.id}" rrifConversionAge is only valid on RRSP accounts and must be an integer from 55 to 71 (got ${account.rrifConversionAge}).`,
      );
    }
    if (account.balance < 0) {
      errors.push(`Account "${account.id}" has a negative balance (${account.balance}); balances cannot be negative.`);
    }
    if (
      account.bookValue !== undefined &&
      (account.type !== "nonreg" || !Number.isFinite(account.bookValue) || account.bookValue < 0)
    ) {
      errors.push(
        `Account "${account.id}" bookValue is only valid as a non-negative non-registered ACB (got ${account.bookValue}).`,
      );
    }
    const mix = account.assetMix;
    if (account.type === "cash") {
      if (mix !== undefined) {
        errors.push(`Account "${account.id}" is a cash account; cash accounts have no assetMix (remove the mix).`);
      }
      if (account.interestRate !== undefined && (!Number.isFinite(account.interestRate) || account.interestRate < 0)) {
        errors.push(
          `Account "${account.id}" interestRate must be a non-negative number (got ${account.interestRate}).`,
        );
      }
    } else {
      if (mix === undefined) {
        errors.push(`Account "${account.id}" needs an assetMix with equity/bond/cash components summing to 1.`);
      } else {
        const { equity, bond, cash } = mix;
        for (const [component, value] of [
          ["equity", equity],
          ["bond", bond],
          ["cash", cash],
        ] as const) {
          if (value < 0) {
            errors.push(
              `Account "${account.id}" assetMix.${component} is negative (${value}); each component must be >= 0.`,
            );
          }
        }
        const sum = equity + bond + cash;
        if (Math.abs(sum - 1) > 0.001) {
          errors.push(`Account "${account.id}" assetMix components sum to ${sum} but must sum to 1 (within 0.001).`);
        }
      }
    }
  }

  if (
    plan.rrspDeductionLimit !== undefined &&
    (!Number.isFinite(plan.rrspDeductionLimit) || plan.rrspDeductionLimit < 0)
  ) {
    errors.push(`plan.rrspDeductionLimit must be a finite non-negative number (got ${plan.rrspDeductionLimit}).`);
  }

  for (const asset of plan.assets) {
    if (asset.value < 0) {
      errors.push(`Asset "${asset.id}" has a negative value (${asset.value}); values cannot be negative.`);
    }
    if (!Number.isFinite(asset.appreciationRate) || asset.appreciationRate < -1) {
      errors.push(
        `Asset "${asset.id}" appreciationRate must be a finite rate of at least -100% (got ${asset.appreciationRate}).`,
      );
    }
  }

  for (const debt of plan.debts) {
    if (debt.balance <= 0) {
      errors.push(`Debt "${debt.id}" balance must be greater than 0 (got ${debt.balance}).`);
    }
    if (debt.monthlyPayment <= 0) {
      errors.push(`Debt "${debt.id}" monthlyPayment must be greater than 0 (got ${debt.monthlyPayment}).`);
    }
    if (debt.paymentFrequency !== undefined && !["monthly", "biweekly", "weekly"].includes(debt.paymentFrequency)) {
      errors.push(
        `Debt "${debt.id}" paymentFrequency "${debt.paymentFrequency}" is not supported (use monthly, biweekly, or weekly).`,
      );
    }
  }

  for (const income of plan.incomes) {
    const setup = income.employmentContribution;
    if (setup !== undefined) {
      const label = `Income "${income.id}" employment RRSP contribution`;
      if (income.kind !== "employment") errors.push(`${label} requires employment income.`);
      if (!setup || (setup.accountId !== null && typeof setup.accountId !== "string")) {
        errors.push(`${label} requires an RRSP destination identifier or a missing destination.`);
      } else {
        const validValue = (value: number, mode: string) =>
          mode === "fixed" ? isCentAmount(value) : Number.isFinite(value) && value >= 0 && value <= 1;
        if (
          !setup.personal ||
          !["fixed", "salary-percent"].includes(setup.personal.mode) ||
          !validValue(setup.personal.value, setup.personal.mode)
        ) {
          errors.push(`${label} personal amount must be non-negative dollars in cents or a rate from 0% to 100%.`);
        }
        if (
          !setup.company ||
          !["fixed", "salary-percent", "match"].includes(setup.company.mode) ||
          !validValue(setup.company.value, setup.company.mode)
        ) {
          errors.push(`${label} company amount must be non-negative dollars in cents or a rate from 0% to 100%.`);
        }
        if (
          setup.recovery !== undefined &&
          (!validValue(setup.recovery?.previousSalaryRate, "salary-percent") ||
            !isCentAmount(setup.recovery?.previousAnnualCap))
        ) {
          errors.push(`${label} has an invalid migrated cap.`);
        }
      }
    }
    if (!Number.isFinite(income.annualAmount) || income.annualAmount < 0) {
      errors.push(`Income "${income.id}" annualAmount must be a non-negative number (got ${income.annualAmount}).`);
    }
    if (!Number.isFinite(income.raiseRate) || income.raiseRate < -1) {
      errors.push(`Income "${income.id}" raiseRate must be a finite rate of at least -100% (got ${income.raiseRate}).`);
    }
    if (income.startAge <= 0) {
      errors.push(`Income "${income.id}" startAge must be a positive age (got ${income.startAge}).`);
    }
    if (income.endAge !== undefined && income.endAge < income.startAge) {
      errors.push(
        `Income "${income.id}" endAge (${income.endAge}) is before its startAge (${income.startAge}); it must end at or after when it starts.`,
      );
    }
    if (income.endAtRetirement !== undefined) {
      if (typeof income.endAtRetirement !== "boolean") {
        errors.push(`Income "${income.id}" endAtRetirement must be a boolean.`);
      } else if (income.kind !== "employment") {
        errors.push(`Income "${income.id}" endAtRetirement is supported only for employment income.`);
      } else if (income.endAtRetirement && income.endAge !== undefined) {
        errors.push(`Income "${income.id}" cannot specify both endAtRetirement and a fixed endAge.`);
      }
    }
    if (income.assumeFullRrspContribution !== undefined) {
      if (typeof income.assumeFullRrspContribution !== "boolean") {
        errors.push(`Income "${income.id}" assumeFullRrspContribution must be a boolean.`);
      } else if (income.kind !== "tax-refund") {
        errors.push(`Income "${income.id}" assumeFullRrspContribution is supported only for tax refund income.`);
      }
    }
    if (income.bonusRate !== undefined) {
      if (!Number.isFinite(income.bonusRate) || income.bonusRate < 0) {
        errors.push(
          `Income "${income.id}" bonusRate must be a non-negative finite fraction of the annual base, e.g. 0.1 for 10% (got ${income.bonusRate}).`,
        );
      } else if (income.kind !== "employment") {
        errors.push(
          `Income "${income.id}" bonusRate is supported only for employment income (remove it from this ${income.kind} stream).`,
        );
      }
    }
  }

  for (const expense of plan.expenses) {
    if (!Number.isFinite(expense.annualAmount) || expense.annualAmount < 0) {
      errors.push(`Expense "${expense.id}" annualAmount must be a non-negative number (got ${expense.annualAmount}).`);
    }
    if (!Number.isFinite(expense.inflationRate) || expense.inflationRate < -1) {
      errors.push(
        `Expense "${expense.id}" inflationRate must be a finite rate of at least -100% (got ${expense.inflationRate}).`,
      );
    }
    if (expense.startAge <= 0) {
      errors.push(`Expense "${expense.id}" startAge must be a positive age (got ${expense.startAge}).`);
    }
    if (expense.endAge !== undefined && expense.endAge < expense.startAge) {
      errors.push(
        `Expense "${expense.id}" endAge (${expense.endAge}) is before its startAge (${expense.startAge}); it must end at or after when it starts.`,
      );
    }
  }

  for (const step of plan.savingsPolicy) {
    if (step.perYearCap !== undefined && step.perYearCap < 0) {
      errors.push(
        `Savings step "${step.id}" perYearCap must be >= 0 (got ${step.perYearCap}); negative savings targets are inconsistent.`,
      );
    }
    if (
      step.matchRate !== undefined &&
      (!Number.isFinite(step.matchRate) || step.matchRate < 0 || step.matchRate > 1)
    ) {
      errors.push(`Savings step "${step.id}" matchRate must be between 0 and 1 (got ${step.matchRate}).`);
    }
    if (step.untilAge !== undefined && step.untilAge <= 0) {
      errors.push(`Savings step "${step.id}" untilAge must be a positive age (got ${step.untilAge}).`);
    }
    if (step.accountId !== undefined) {
      if (typeof step.accountId !== "string" || step.accountId === "") {
        errors.push(`Savings step "${step.id}" accountId must be a non-empty string when set.`);
      } else if (step.target === "mortgage-prepay") {
        errors.push(
          `Savings step "${step.id}" cannot target an account: mortgage prepayment has no destination account.`,
        );
      }
    }
  }

  return errors;
}

/**
 * Validates scenario-level benefit/strategy settings. An empty array means valid.
 * Absent `benefits`/`withdrawalStrategy` are always valid (legacy behavior).
 * Note: `benefits.oas === false` disables GIS at simulation time (GIS eligibility
 * requires qualifying for OAS — canada.ca GIS page), not a validation error.
 */
export function validateScenarioSettings(
  scenario: Pick<Scenario, "benefits" | "withdrawalStrategy" | "payroll">,
): string[] {
  const errors: string[] = [];
  const benefits = scenario.benefits;
  if (benefits !== undefined) {
    if (
      typeof benefits !== "object" ||
      benefits === null ||
      Object.keys(benefits).length !== 3 ||
      !["cpp", "oas", "gis"].every((k) => typeof (benefits as unknown as Record<string, unknown>)[k] === "boolean")
    ) {
      errors.push("benefits must be an object with exactly the boolean flags cpp, oas, gis.");
    }
  }
  const payroll = scenario.payroll;
  if (
    payroll !== undefined &&
    (typeof payroll !== "object" ||
      payroll === null ||
      Array.isArray(payroll) ||
      Object.keys(payroll).length !== 3 ||
      typeof payroll.cpp !== "boolean" ||
      typeof payroll.ei !== "boolean" ||
      typeof payroll.cppOptOut65to69 !== "boolean")
  ) {
    errors.push("payroll must be an object with exactly the boolean flags cpp, ei, cppOptOut65to69.");
  }
  if (
    scenario.withdrawalStrategy !== undefined &&
    scenario.withdrawalStrategy !== "manual" &&
    scenario.withdrawalStrategy !== "tax-minimizing"
  ) {
    errors.push(
      `withdrawalStrategy must be "manual" or "tax-minimizing" (got ${String(scenario.withdrawalStrategy)}).`,
    );
  }
  return errors;
}
