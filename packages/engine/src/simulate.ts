import tablesJson from "../data/tax/ca-2026.json";
import { applyIndexation, loadTables, type TaxYearTables } from "./tax/tables";
import {
  validatePlan,
  validateScenarioSettings,
  type AccountPlan,
  type AccountType,
  type EmploymentContribution,
  type Plan,
  type PlannedWithdrawals,
  type ReturnSeries,
  type Scenario,
  type SimulationResult,
  type WithdrawalPlanMetadata,
  type YearResult,
} from "./types";
import { solveTaxableWithdrawal } from "./accounts/taxableWithdrawal";
import { planWithdrawalPolicy, resolveWithdrawalFillTarget } from "./strategy/withdrawalPlanner";
import { federalTax, taxableCapitalGain, taxableIncome, type IncomeForTax } from "./tax/federal";
import { ontarioTax } from "./tax/ontario";
import { annualPayroll, payrollTablesForYear } from "./tax/payroll";
import { oasClawback } from "./tax/oasClawback";
import { gisAnnual } from "./benefits/gis";
import { DEFAULT_RRIF_CONVERSION_AGE, isRrifYear, rrifMinimum } from "./benefits/rrif";
import { oasForAge } from "./benefits/oas";
import { tfsaRoomNextYear, rrspRoomEarn } from "./accounts/rooms";
import { mortgageYear } from "./mortgage";
import { allocateSurplus, matchedDeposit, type TargetedDeposit } from "./accounts/flows";

/** Storage-boundary rounding: money leaves the engine as whole cents. */
function roundCent(x: number): number {
  return Math.round(x * 100) / 100;
}

function roundCent4(x: number): number {
  return Math.round(x * 1_000_000) / 1_000_000;
}

/** Round recorded shares together, in plan order, without changing the underlying operations. */
function reportCents(shares: number[], total: number, caps?: number[]): number[] {
  let last = shares.length - 1;
  while (last >= 0 && shares[last] === 0) last--;
  const totalCents = Math.round(total * 100);
  let remainingCapacity = caps?.reduce((sum, cap) => sum + Math.round(cap * 100), 0) ?? 0;
  let applied = 0;
  let reportedCents = 0;
  return shares.map((share, index) => {
    if (share === 0) return 0;
    applied += share;
    let nextCents = index === last ? totalCents : Math.round(applied * 100);
    if (caps) {
      const cap = Math.round(caps[index]! * 100);
      remainingCapacity -= cap;
      // Keep this share within its deposit while reserving enough capacity to finish allocating the match.
      nextCents = Math.max(totalCents - remainingCapacity, Math.min(nextCents, reportedCents + cap));
    }
    const amount = (nextCents - reportedCents) / 100;
    reportedCents = nextCents;
    return amount;
  });
}

type AccountDetail = NonNullable<YearResult["accountBreakdown"]>[number];
const accountTypes = ["tfsa", "rrsp", "nonreg", "cash"] as const;

interface AccountState {
  id: string;
  name?: string;
  type: AccountPlan["type"];
  balance: number;
  mix: AccountPlan["assetMix"];
  interestRate?: number; // cash accounts only
  rrifConversionAge: number;
}

interface AssetState {
  id: string;
  name?: string;
  kind: "primary-home" | "other";
  value: number;
  originalValue: number; // ACB = value at projection start
  appreciationRate: number;
  sellEvent: { age: number; costsPct: number } | undefined;
}

function sumType(accounts: AccountState[], type: AccountPlan["type"]): number {
  return accounts.reduce((s, a) => (a.type === type ? s + a.balance : s), 0);
}

function roundBal(accounts: AccountState[], type: AccountPlan["type"]): number {
  return roundCent(sumType(accounts, type));
}

function reportBalances(
  accounts: AccountState[],
  details: Map<AccountState, AccountDetail>,
  key: "openingBalance" | "closingBalance",
): void {
  for (const type of accountTypes) {
    const group = accounts.filter((account) => account.type === type);
    const balances = group.map((account) => account.balance);
    const rounded = reportCents(
      balances,
      balances.reduce((sum, balance) => sum + balance, 0),
    );
    group.forEach((account, index) => {
      details.get(account)![key] = rounded[index]!;
    });
  }
}

/** Full-year tax (federal + Ontario incl. surtax + OAS recovery) on an income shape. */
function taxOf(
  income: IncomeForTax,
  tables: TaxYearTables,
  oasReceived: number,
): {
  federal: number;
  provincial: number;
  surtax: number;
  oasClawback: number;
  ontarioHealthPremium: number;
  ontarioTaxReduction: number;
  ontarioLift: number;
  total: number;
  taxable: number;
} {
  const fed = federalTax(income, tables);
  const ont = ontarioTax(income, tables);
  const taxable = taxableIncome(income);
  // OAS recovery tax exists only once OAS is received (age >= 65).
  const claw = income.age >= 65 ? Math.min(Math.max(0, oasReceived), oasClawback(taxable, tables)) : 0;
  return {
    federal: fed.tax,
    provincial: ont.tax,
    surtax: ont.surtax,
    oasClawback: claw,
    ontarioHealthPremium: ont.healthPremium,
    ontarioTaxReduction: ont.taxReduction,
    ontarioLift: ont.lift,
    total: fed.tax + ont.total + claw,
    taxable,
  };
}

/**
 * Deterministic year stepper — the contract the UI and the Monte Carlo runner use.
 *
 * Per-year order (plan Task 12):
 *  1. lifecycle events: retirement at `retirementAge`; CPP/OAS start events; asset sale
 *     per sellEvent.age — proceeds net of costs go to non-registered and half the gain
 *     (ACB = value at projection start) enters this year's taxable income;
 *  2. income: each stream grows at its own raiseRate from startAge; GIS per Task 7,
 *     evaluated on this year's income streams plus the PRIOR year's RRSP/TFSA
 *     withdrawals (documented sequencing simplification);
 *  3. mortgage per Task 10 — `mortgageYear` returns fields only, so the STEPPER detects
 *     negative amortization (end balance above start balance while payment > 0) and
 *     emits the warning itself;
 *  4. net cash flow = after-tax income − expenses − mortgage payment;
 *  5. surplus -> savings policy by priority via `allocateSurplus`; or deficit ->
 *     withdrawals in `withdrawalOrder` with RRSP/non-reg draws grossed up for their tax.
 *     The mandatory RRIF minimum (each converted account, the year after
 *     its conversion age) is
 *     withdrawn first and always, counted in rrsp withdrawals, and returns to cash.
 *     TFSA room follows the Task 9 contract: `tfsaRoomNextYear` receives room NET of
 *     this year's contributions; the seed is cumulativeRoomAsOf2026 for residents
 *     eligible at projection start (it already includes the 2026 limit).
 *  6. account growth on post-flow balances, each account at its own asset mix;
 *  7. final tax including RRSP withdrawals; marginalRate recorded numerically;
 *  8. shortfall = unfunded need after prioritizing tax, then mortgage, then living
 *     expenses. Unpaid installments stay owed in the mortgage balance.
 *
 * Employer-funded RRSP amounts are direct deposits and taxable employment
 * benefits offset by a deduction. Configured personal deposits use net wages and also earn a deduction.
 */
export function simulate(
  plan: Plan,
  scenario: Scenario,
  returns: ReturnSeries,
  tables: TaxYearTables = loadTables(tablesJson),
  planned?: PlannedWithdrawals,
): SimulationResult {
  const errors = validatePlan(plan);
  const scenarioErrors = validateScenarioSettings(scenario);
  if (errors.length > 0 || scenarioErrors.length > 0) {
    throw new Error(`validatePlan: ${[...errors, ...scenarioErrors].join(" ")}`);
  }
  if ((scenario.payroll?.cpp || scenario.payroll?.ei) && tables.payroll === undefined) {
    throw new Error(
      "Tax tables: employee payroll parameters are required when CPP or EI payroll deductions are enabled.",
    );
  }

  // Tax-minimizing policy: injected `planned` (candidate evaluation, runners) is used
  // verbatim and NEVER replans or attaches metadata; only the top-level deterministic
  // path without an injected plan plans internally and attaches the planning metadata.
  let policy: PlannedWithdrawals | null = null;
  let withdrawalPlan: WithdrawalPlanMetadata | undefined;
  if (scenario.withdrawalStrategy === "tax-minimizing") {
    if (planned !== undefined) {
      policy = planned;
    } else {
      const plannerOutput = planWithdrawalPolicy(plan, scenario, tables);
      policy = plannerOutput.planned;
      withdrawalPlan = plannerOutput.metadata;
    }
  }

  // Withdrawal-order contract: tfsa/nonreg/rrsp exactly once each, cash at most
  // once (and only ever drawn when named cash accounts exist).
  const orderCounts = new Map<AccountType, number>();
  for (const t of scenario.withdrawalOrder) orderCounts.set(t, (orderCounts.get(t) ?? 0) + 1);
  for (const t of ["tfsa", "nonreg", "rrsp"] as const) {
    if (orderCounts.get(t) !== 1) {
      throw new Error(`withdrawalOrder must include "${t}" exactly once (got ${orderCounts.get(t) ?? 0}).`);
    }
  }
  if ((orderCounts.get("cash") ?? 0) > 1) {
    throw new Error('withdrawalOrder must include "cash" at most once.');
  }
  for (const t of orderCounts.keys()) {
    if (t !== "cash" && t !== "tfsa" && t !== "nonreg" && t !== "rrsp") {
      throw new Error(`withdrawalOrder contains unknown account type "${t}".`);
    }
  }

  const hasNamedCash = plan.accounts.some((a) => a.type === "cash");
  // Engine cash-first fallback: when named cash accounts exist but the stored
  // (legacy) order predates cash, cash is drawn first as the most liquid bucket.
  // An explicit order that already positions cash is respected verbatim.
  const withdrawalOrder =
    hasNamedCash && !orderCounts.has("cash")
      ? ["cash" as const, ...scenario.withdrawalOrder]
      : scenario.withdrawalOrder;

  const startAge = plan.profile.currentAge;
  const endAge = plan.profile.endAge;

  const accounts: AccountState[] = plan.accounts.map((a) => ({
    id: a.id,
    ...(a.name === undefined ? {} : { name: a.name }),
    type: a.type,
    balance: a.balance,
    mix: a.assetMix,
    rrifConversionAge: a.rrifConversionAge ?? DEFAULT_RRIF_CONVERSION_AGE,
    ...(a.interestRate === undefined ? {} : { interestRate: a.interestRate }),
  }));
  const availableSavingsAccounts = {
    tfsa: accounts.some((account) => account.type === "tfsa"),
    rrsp: accounts.some((account) => account.type === "rrsp"),
    nonreg: accounts.some((account) => account.type === "nonreg"),
  };
  const assetStates: AssetState[] = plan.assets.map((h) => ({
    id: h.id,
    ...(h.name === undefined ? {} : { name: h.name }),
    kind: h.kind,
    value: h.value,
    originalValue: h.value,
    appreciationRate: h.appreciationRate,
    sellEvent: h.sellEvent ? { ...h.sellEvent } : undefined,
  }));
  const debt = plan.debts.find((d) => d.kind === "mortgage");
  let debtBalance = debt?.balance ?? 0; // local: simulate must NEVER mutate the plan
  let cashBalance = 0;

  // TFSA room seeding (Task 9 contract): the 2026 cumulative for residents eligible
  // since roomStartAge — it already includes the 2026 limit, so the first roll adds the
  // NEXT year's limit. RRSP room starts at the plan's entered NOA deduction limit (default 0).
  let tfsaRoom = startAge >= tables.tfsa.roomStartAge ? tables.tfsa.cumulativeRoomAsOf2026 : 0;
  let rrspRoom = plan.rrspDeductionLimit ?? 0;
  let priorEarnedIncome = 0;

  const returnByAge = new Map(returns.years.map((y) => [y.age, y]));

  let prevWithdrawals: YearResult["withdrawals"] = { tfsa: 0, rrsp: 0, nonreg: 0 }; // GIS uses the prior year's draws
  let prevCashInterest = 0; // prior year's cash-account interest counts as GIS income (principal never does)

  // Aggregate non-reg basis (ACB), plan Task 14 — tracked in aggregate because
  // Withdrawals are proportional by balance, so the aggregate basis ratio applies to every draw.
  let nonregBook = plan.accounts.reduce((sum, a) => sum + (a.type === "nonreg" ? (a.bookValue ?? a.balance) : 0), 0);
  let prevTaxableGains = 0; // prior year's taxable capital gains (sales + non-reg draws) count as GIS income

  let failureAge: number | undefined;
  let worstShortfallAge: number | undefined;
  let worstShortfall = 0;
  let postRetirementShortfall = false;
  // A match step without eligible wages becomes an ordinary employee contribution,
  // including the guard against redepositing a proactive RRSP draw.
  const savingsWithoutEmployerMatch = plan.savingsPolicy.map((step) =>
    step.target === "rrsp-match" ? { ...step, target: "rrsp" as const, matchRate: undefined } : step,
  );

  const years: YearResult[] = [];

  for (let age = startAge; age <= endAge; age++) {
    // The loaded table is for its labelled calendar year. Tax parameters are
    // indexed from that year to each projected calendar year.
    const projectedYear = plan.profile.birthYear + age;
    const yearOffset = Math.max(0, projectedYear - tables.year);
    const yearTables = applyIndexation(tables, yearOffset);
    const fillTargetTaxable =
      policy?.fillTarget === undefined
        ? (policy?.fillTargetTaxable ?? 0)
        : resolveWithdrawalFillTarget(policy.fillTarget, yearTables);
    const r = returnByAge.get(age) ?? { age, equity: 0, bond: 0, cash: 0 };
    const events: string[] = [];
    const warnings: string[] = [];
    const accountDetails = new Map<AccountState, AccountDetail>(
      accounts.map((account) => [
        account,
        {
          id: account.id,
          ...(account.name === undefined ? {} : { name: account.name }),
          type: account.type,
          openingBalance: 0,
          closingBalance: 0,
          withdrawals: 0,
          contributions: 0,
        },
      ]),
    );
    reportBalances(accounts, accountDetails, "openingBalance");

    // ---- 0. Cash interest (documented timing): interest accrues on the OPENING
    // named-cash balances and is credited to the accounts BEFORE any flows, so the
    // same year's withdrawals can draw it. It is ordinary income taxed this year
    // (CRA Line 12100: interest "form[s] part of your total income"), counted once —
    // the credit lands in the balance and the taxable amount folds into
    // otherTaxableIncome; it is NOT added to the spendable `cash` line. Principal
    // is never taxed. Zero-rate accounts and legacy plans accrue nothing.
    let cashInterest = 0;
    for (const a of accounts) {
      if (a.type !== "cash") continue;
      const rate = a.interestRate ?? 0;
      if (rate === 0 || a.balance <= 0) continue;
      const interest = roundCent(a.balance * rate);
      a.balance = roundCent(a.balance + interest);
      cashInterest += interest;
      if (interest !== 0) accountDetails.get(a)!.cashInterest = interest;
    }
    // Per-account interest is cent-rounded; round the aggregate too so the
    // reported field carries no floating-point noise into JSON/tax inputs.
    cashInterest = roundCent(cashInterest);

    // ---- 1. Retirement event
    if (age === scenario.retirementAge) events.push("retirement");

    // ---- 2. Income (streams grow at their own raiseRate; CG streams are event-driven)
    // Benefit flags (absent = all received, legacy) only GATE the user's configured
    // streams. GIS additionally requires positive gross OAS income in the current year.
    const benefits = scenario.benefits ?? { cpp: true, oas: true, gis: true };
    const isActive = (s: { startAge: number; endAge?: number }) =>
      age >= s.startAge && (s.endAge === undefined || age <= s.endAge);
    const grown = (s: { annualAmount: number; startAge: number; raiseRate: number }) =>
      roundCent(s.annualAmount * Math.pow(1 + s.raiseRate, age - s.startAge));

    let employment = 0;
    const contributionRequests: EmploymentDepositRequest[] = [];
    let cpp = 0;
    let oas = 0;
    let otherPlan = 0;
    // Tax refunds are non-taxable cash. Fixed refunds are known now; the full-RRSP
    // refund depends on this year's tax and is settled with the cash flow below.
    let fixedTaxRefund = 0;
    let fullRrspRefundStream: { id: string; name?: string; sourceIndex: number } | undefined;
    const incomeBreakdown: NonNullable<YearResult["incomeBreakdown"]> = [];
    for (const [sourceIndex, s] of plan.incomes.entries()) {
      if (!isActive(s)) continue;
      if (s.kind === "employment" && s.endAtRetirement && age >= scenario.retirementAge) continue;
      if (s.kind === "tax-refund" && s.assumeFullRrspContribution) {
        // Several calculated refunds would deduct the same RRSP room twice; only the first counts.
        if (fullRrspRefundStream) {
          warnings.push(
            `Income "${s.name ?? s.id}" also assumes a full RRSP contribution; the refund is counted once, under "${fullRrspRefundStream.name ?? fullRrspRefundStream.id}".`,
          );
        } else {
          fullRrspRefundStream = { id: s.id, ...(s.name === undefined ? {} : { name: s.name }), sourceIndex };
        }
        continue;
      }
      const amount = grown(s);
      let received = s.kind === "oas" ? oasForAge(age, amount, yearTables) : amount;
      if (s.kind === "employment") {
        // Annual bonus (optional fraction of the raised base, 10% = 0.1): paid the
        // same year as the raised base — no separate payout date — and counted ONCE
        // in this year's gross employment income, so the existing tax, GIS
        // employment-income test, RRSP room earned, and surplus/savings allocation
        // all see it through their normal paths. Absent/0 = no bonus (legacy).
        const bonusRate = s.bonusRate ?? 0;
        const bonus = bonusRate > 0 ? roundCent(amount * bonusRate) : 0;
        received = amount + bonus;
        employment += received;
        const setup = s.employmentContribution;
        if (setup) contributionRequests.push({ setup, baseSalary: amount, grossPay: received, name: s.name ?? s.id });
      } else if (s.kind === "cpp" && benefits.cpp) cpp += amount;
      else if (s.kind === "oas" && benefits.oas) {
        oas += received;
      } else if (s.kind === "other") otherPlan += amount;
      else if (s.kind === "tax-refund") fixedTaxRefund += amount;
      else continue;
      incomeBreakdown.push({
        id: s.id,
        ...(s.name === undefined ? {} : { name: s.name }),
        kind: s.kind,
        amount: roundCent(received),
        sourceIndex,
      });
      // Gated-off CPP/OAS streams contribute nothing this year — they are not
      // reclassified as other income and no entitlement amount is invented.
      if (s.startAge === age && ((s.kind === "cpp" && benefits.cpp) || (s.kind === "oas" && benefits.oas))) {
        events.push(`${s.kind}-start`);
      }
    }

    // Normalize the sum before applying payroll cutoffs or using it in cash flow.
    employment = roundCent(employment);
    const taxForYear = (income: IncomeForTax) => taxOf(income, yearTables, oas);

    let expenses = 0;
    const expenseBreakdown: NonNullable<YearResult["expenseBreakdown"]> = [];
    for (const [sourceIndex, e] of plan.expenses.entries()) {
      if (!isActive(e)) continue;
      const amount = e.annualAmount * Math.pow(1 + e.inflationRate, age - e.startAge);
      expenses += amount;
      expenseBreakdown.push({ id: e.id, ...(e.name === undefined ? {} : { name: e.name }), amount, sourceIndex });
    }

    // ---- 1b. Asset sales (value grown through prior years; sold assets never grow again).
    // Initial value is the v1 cost-base proxy; gain = net proceeds − initial value.
    const openingIdleCash = cashBalance;
    const mortgageOpeningBalance = debtBalance;
    let assetSaleToIdleCash = 0;
    let assetSaleToNonreg = 0;
    let capitalGains = 0;
    let saleProceeds = 0;
    let primaryHomeSaleProceeds = 0;
    const assetSales = new Map<AssetState, number>();
    for (const asset of assetStates) {
      if (asset.sellEvent && age === asset.sellEvent.age) {
        const netProceeds = asset.value * (1 - asset.sellEvent.costsPct);
        saleProceeds += netProceeds;
        if (asset.kind === "primary-home") primaryHomeSaleProceeds += netProceeds;
        else capitalGains += Math.max(0, netProceeds - asset.originalValue);
        assetSales.set(asset, netProceeds);
        events.push(asset.kind === "primary-home" ? "home-sold" : "other-asset-sold");
      }
    }

    const reportedSaleProceeds = saleProceeds;
    const mortgagePayoffFromSale = Math.min(debtBalance, primaryHomeSaleProceeds);
    debtBalance = Math.max(0, debtBalance - mortgagePayoffFromSale);
    saleProceeds = Math.max(0, saleProceeds - mortgagePayoffFromSale);

    // ---- 1c. Asset-sale proceeds land in non-registered BEFORE this year's funding,
    // so the freed-up cash can pay the same year's obligations.
    const saleDestination = accounts.some((a) => a.type === "nonreg") ? "nonreg" : "idleCash";
    if (assetSales.size > 0 && saleProceeds > 0) {
      if (saleDestination === "nonreg") {
        const deposits = distributeAccountFlow(accounts, "nonreg", saleProceeds, false);
        const amounts = reportCents(
          deposits.map(({ amount }) => amount),
          saleProceeds,
        );
        deposits.forEach(({ account }, index) => {
          if (amounts[index] !== 0) accountDetails.get(account)!.assetSaleDeposit = amounts[index]!;
        });
        assetSaleToNonreg = saleProceeds;
        nonregBook += saleProceeds; // fresh cash: basis = its value (asset gain taxed separately)
      } else {
        assetSaleToIdleCash = saleProceeds;
        cashBalance += saleProceeds;
      }
    }

    // ---- 3. Mortgage (Task 10); negative-amortization detection is the stepper's job
    const mortgageStart = debtBalance;
    const paymentsPerYear = debt?.paymentFrequency === "biweekly" ? 26 : debt?.paymentFrequency === "weekly" ? 52 : 12;
    const mres =
      debt && debtBalance > 0
        ? mortgageYear({
            balance: debtBalance,
            annualRate: debt.rate,
            monthlyPayment: debt.monthlyPayment,
            paymentsPerYear,
          })
        : { endBalance: debtBalance, interest: 0, principalPaid: 0, paymentsMade: 0 };
    if (debt && debt.monthlyPayment > 0 && mres.endBalance > mortgageStart + 0.005) {
      warnings.push(
        `negative amortization: mortgage payment ($${debt.monthlyPayment} x ${paymentsPerYear}/yr) does not cover interest at age ${age}; balance grows`,
      );
    }
    const mortgageCash =
      debt && debtBalance > 0
        ? // A partial final mortgage year takes at most the balance plus its interest —
          // `paymentsMade x payment` would otherwise bill payments that were never due.
          Math.min(mres.paymentsMade * debt.monthlyPayment, mortgageStart + mres.interest)
        : 0;

    // Unused room carries and is reported after 71 (CRA keeps it); deposits stop because no account is unconverted.
    const roomRr = rrspRoom;
    const eligibleRrspAccounts = accounts.filter(
      (account) => account.type === "rrsp" && age <= account.rrifConversionAge,
    );
    // Accounts a savings step may name: unique ids only, and RRSPs only before conversion.
    const targetableAccounts = new Map<string, AccountState["type"]>();
    for (const account of accounts) {
      const unique = accounts.filter((other) => other.id === account.id).length === 1;
      if (unique && (account.type !== "rrsp" || eligibleRrspAccounts.includes(account)))
        targetableAccounts.set(account.id, account.type);
    }
    for (const step of plan.savingsPolicy) {
      if (step.accountId === undefined || step.target === "mortgage-prepay") continue;
      if (step.untilAge !== undefined && age > step.untilAge) continue;
      const type = step.target === "rrsp-match" ? "rrsp" : step.target;
      const matches = accounts.filter((account) => account.id === step.accountId);
      if (matches.length !== 1 || matches[0]!.type !== type)
        warnings.push(
          `Savings step ${step.priority}: the selected ${type.toUpperCase()} account is unavailable, so the step was skipped. Choose another account or "All ${type.toUpperCase()} accounts" in Savings.`,
        );
    }

    // Mandatory RRIF and proactive draws use only the balance available before savings.
    const rrspAtStart = sumType(accounts, "rrsp");
    let rrifDue = 0;
    let convertedRrspAtStart = 0;
    // Each converted account owes its own minimum (opening balance x factor for age at Jan 1).
    const rrifMinimums = new Map<AccountState, number>();
    if (rrspAtStart > 0) {
      for (const account of accounts) {
        if (account.type !== "rrsp" || !isRrifYear(age, account.rrifConversionAge) || account.balance <= 0) continue;
        convertedRrspAtStart += account.balance;
        const { minimum } = rrifMinimum(account.balance, age - 1, yearTables);
        rrifMinimums.set(account, minimum);
        rrifDue += minimum;
      }
      rrifDue = Math.min(rrifDue, rrspAtStart);
    }
    const convertedRrspAfterMinimum = Math.max(0, convertedRrspAtStart - rrifDue);
    // Under $1.00 left after the minimums counts as no balance: the converted share is then 0 (D11), so
    // rounding dust cannot flip the pension credit or the marginal-rate probe.
    const allRrspAfterMinimum = Math.max(0, rrspAtStart - rrifDue);
    const balances = {
      tfsa: sumType(accounts, "tfsa"),
      rrsp: rrspAtStart,
      nonreg: sumType(accounts, "nonreg"),
      debt: mres.endBalance,
    };
    const employmentTax = (employerBenefit: number, personal: number, policyRrspDeduction = 0) => {
      const payrollWarnings: string[] = [];
      const grossEmployment = roundCent(employment + employerBenefit);
      const payroll = annualPayroll(
        grossEmployment,
        cpp,
        age,
        scenario.payroll,
        yearTables.payroll ? payrollTablesForYear(yearTables.payroll, projectedYear) : undefined,
        payrollWarnings,
      );
      const netPayrollCost = roundCent(payroll.total - payroll.eiRefund);
      const incomeAfterWithdrawals = (rrspDraw: number, nonregGain: number): IncomeForTax => ({
        employmentIncome: grossEmployment,
        employmentRrspDeduction: roundCent(employerBenefit + personal + policyRrspDeduction),
        payrollCreditAmount: roundCent(payroll.cppBase + payroll.ei - payroll.eiRefund),
        enhancedCppDeduction: payroll.enhancedCppDeduction,
        otherTaxableIncome: cpp + oas + otherPlan + cashInterest,
        rrspWithdrawals: rrspDraw,
        pensionEligibleIncome:
          age >= 65
            ? Math.min(
                rrspDraw,
                rrifDue +
                  (allRrspAfterMinimum >= 1
                    ? Math.max(0, rrspDraw - rrifDue) * (convertedRrspAfterMinimum / allRrspAfterMinimum)
                    : 0),
              )
            : 0,
        capitalGains: capitalGains + nonregGain,
        dividendsEligible: 0,
        age,
      });
      return { payroll, payrollWarnings, netPayrollCost, incomeAfterWithdrawals };
    };
    const employmentDeposits = settleEmploymentDeposits(
      contributionRequests,
      accounts,
      roomRr,
      (personal, company) => {
        const { netPayrollCost, incomeAfterWithdrawals } = employmentTax(company, personal);
        const income = incomeAfterWithdrawals(0, 0);
        const taxWithoutWages = taxForYear({
          ...income,
          employmentIncome: 0,
          employmentRrspDeduction: 0,
          payrollCreditAmount: 0,
          enhancedCppDeduction: 0,
        }).total;
        const wageTax = Math.max(0, taxForYear(income).total - taxWithoutWages);
        return employment - netPayrollCost - wageTax;
      },
      warnings,
      new Set(eligibleRrspAccounts.map((account) => account.id)),
    );
    const { personal, company: employerContribution, match: employmentMatch, blockedCompany } = employmentDeposits;
    const directRrsp = roundCent(personal + employerContribution + employmentMatch);
    const remainingRooms = { tfsa: tfsaRoom, rrsp: roomRr - directRrsp };

    const hasEmploymentEmployerDeposit = employerContribution > 0 || employmentMatch > 0;
    if (
      hasEmploymentEmployerDeposit &&
      employment > 0 &&
      plan.savingsPolicy.some(
        (step) =>
          step.target === "rrsp-match" &&
          (step.matchRate ?? 0) > 0 &&
          (step.untilAge === undefined || age <= step.untilAge),
      )
    ) {
      warnings.push(
        "A legacy RRSP savings match overlaps with a company deposit from an employment RRSP setup. Savings steps deposit personal funds only this year. Review the legacy match in Savings and assign company contributions to the appropriate employment income.",
      );
    }
    const savingsPolicy =
      employment > 0 && !hasEmploymentEmployerDeposit ? plan.savingsPolicy : savingsWithoutEmployerMatch;

    const quote = (legacyMatch: number, matchLimit?: number, policyRrspDeduction = 0) => {
      const { payroll, payrollWarnings, netPayrollCost, incomeAfterWithdrawals } = employmentTax(
        roundCent(employerContribution + employmentMatch + legacyMatch),
        personal,
        policyRrspDeduction,
      );
      const gis =
        age >= 65 && benefits.gis && oas > 0
          ? gisAnnual(
              age,
              {
                cpp,
                rrspRrifWithdrawals: prevWithdrawals.rrsp,
                employmentIncome: employment - netPayrollCost,
                otherTaxableIncome: otherPlan + prevTaxableGains + prevCashInterest,
                tfsaWithdrawals: prevWithdrawals.tfsa,
              },
              yearTables,
            )
          : 0;
      const plannedRrspDraw =
        fillTargetTaxable > 0
          ? roundCent(
              Math.min(
                Math.max(0, rrspAtStart - rrifDue),
                Math.max(0, fillTargetTaxable - taxableIncome(incomeAfterWithdrawals(rrifDue, 0))),
              ),
            )
          : 0;
      const fundedRrspDraw = rrifDue + plannedRrspDraw;
      // Include the draws' own tax before choosing between savings and deficit funding.
      const incomeWithDue = incomeAfterWithdrawals(fundedRrspDraw, 0);
      const taxWithDue = taxForYear(incomeWithDue);
      // Full-RRSP refund: the tax saved by deducting the year's available room (the entered limit in the first
      // year, then 18% of the prior year's earned income, capped by the annual limit) beyond every RRSP deposit
      // already deducted. The refund itself is not taxable income.
      let fullRrspRefund = 0;
      // D12: no refund once every RRSP account has converted (a RRIF takes no contributions). With no RRSP account
      // at all the refund is still modelled: it is a hypothetical deduction, not a deposit. Room accrual stays age <= 71.
      const rrspAccountList = accounts.filter((account) => account.type === "rrsp");
      const canStillContribute =
        rrspAccountList.length === 0 || rrspAccountList.some((account) => age <= account.rrifConversionAge);
      if (fullRrspRefundStream && employment > 0 && age <= 71 && canStillContribute) {
        const newRoom =
          age === startAge ? (plan.rrspDeductionLimit ?? 0) : rrspRoomEarn(age, priorEarnedIncome, 0, tables);
        const alreadyDeducted = incomeWithDue.employmentRrspDeduction ?? 0;
        const extraDeduction = Math.max(0, Math.min(roomRr, newRoom) - alreadyDeducted);
        if (extraDeduction > 0) {
          const taxWithFullContribution = taxForYear({
            ...incomeWithDue,
            employmentRrspDeduction: roundCent(alreadyDeducted + extraDeduction),
          });
          fullRrspRefund = roundCent(Math.max(0, taxWithDue.total - taxWithFullContribution.total));
        }
      }
      const taxRefund = roundCent(fixedTaxRefund + fullRrspRefund);
      const cash =
        employment + cpp + oas + otherPlan + gis + taxRefund + fundedRrspDraw + cashBalance - netPayrollCost - personal;
      const obligation = expenses + taxWithDue.total + mortgageCash;
      const surplusWithoutProactiveDraw =
        plannedRrspDraw > 0
          ? cash - plannedRrspDraw - expenses - mortgageCash - taxForYear(incomeAfterWithdrawals(rrifDue, 0)).total
          : undefined;
      const allocate = (rooms: typeof remainingRooms) =>
        allocateSurplus(
          cash - obligation,
          savingsPolicy,
          rooms,
          balances,
          debt,
          age,
          { ...availableSavingsAccounts, rrsp: eligibleRrspAccounts.length > 0 },
          plannedRrspDraw > 0,
          matchLimit,
          surplusWithoutProactiveDraw,
          targetableAccounts,
        );
      const allocation = cash >= obligation ? allocate(remainingRooms) : undefined;
      // First year with no entered NOA limit: would the same surplus have funded an RRSP step if room were free?
      // Only then is the empty room the binding constraint (D13).
      const allocationWithFreeRoom =
        allocation && age === startAge && (plan.rrspDeductionLimit ?? 0) === 0
          ? allocate({ ...remainingRooms, rrsp: Number.MAX_SAFE_INTEGER })
          : undefined;
      return {
        payroll,
        payrollWarnings,
        gis,
        incomeAfterWithdrawals,
        plannedRrspDraw,
        fundedRrspDraw,
        taxWithDue,
        fullRrspRefund,
        taxRefund,
        cash,
        obligation,
        allocation,
        allocationWithFreeRoom,
      };
    };

    const settleQuote = (policyRrspDeduction: number) => {
      let result = quote(0, undefined, policyRrspDeduction);
      const initialMatch = result.allocation?.employerMatch ?? 0;
      if (initialMatch > 0) {
        result = quote(initialMatch, undefined, policyRrspDeduction);
        const observedMatch = roundCent(result.allocation?.employerMatch ?? 0);
        if (observedMatch !== roundCent(initialMatch)) {
          // Across the EI refund cutoff, an unconstrained quote can oscillate.
          // Find the largest match whose own payroll cost the allocation can fund.
          let low = 0;
          let high = Math.floor(remainingRooms.rrsp * 50 + 1e-8);
          if (observedMatch < initialMatch) high = Math.round(initialMatch * 100) - 1;
          while (low < high) {
            const middle = low + Math.ceil((high - low) / 2);
            const trial = quote(middle / 100, undefined, policyRrspDeduction);
            if (Math.round((trial.allocation?.employerMatch ?? 0) * 100) >= middle) low = middle;
            else high = middle - 1;
          }
          result = quote(low / 100, low / 100, policyRrspDeduction);
        }
      }
      return result;
    };

    let policyRrspDeduction = 0;
    let settled = settleQuote(policyRrspDeduction);
    let fixedPointReached = false;
    for (let iteration = 0; iteration < 50; iteration++) {
      const landedPolicyPersonal = roundCent(
        Math.max(0, (settled.allocation?.contributions.rrsp ?? 0) - (settled.allocation?.employerMatch ?? 0)),
      );
      if (landedPolicyPersonal === policyRrspDeduction) {
        fixedPointReached = true;
        break;
      }
      policyRrspDeduction = landedPolicyPersonal;
      settled = settleQuote(policyRrspDeduction);
    }
    if (!fixedPointReached)
      warnings.push(`RRSP savings deduction did not settle to the cent after 50 iterations at age ${age}.`);
    const {
      payroll,
      payrollWarnings,
      gis,
      incomeAfterWithdrawals,
      plannedRrspDraw,
      fundedRrspDraw,
      taxWithDue,
      fullRrspRefund,
      taxRefund,
      cash,
      obligation,
      allocation,
      allocationWithFreeRoom,
    } = settled;
    warnings.push(...payrollWarnings);
    if (fullRrspRefundStream && fullRrspRefund > 0) {
      incomeBreakdown.push({ ...fullRrspRefundStream, kind: "tax-refund", amount: fullRrspRefund });
      incomeBreakdown.sort((a, b) => (a.sourceIndex ?? 0) - (b.sourceIndex ?? 0));
    }

    const withdrawals: YearResult["withdrawals"] = { tfsa: 0, rrsp: fundedRrspDraw, nonreg: 0 };
    const contributions: YearResult["contributions"] = { tfsa: 0, rrsp: directRrsp, nonreg: 0 };
    let contributionsCash = 0;
    const legacyMatch = roundCent(allocation?.employerMatch ?? 0);
    const employerMatch = roundCent(employmentMatch + legacyMatch);
    let mortgagePrepay = 0;
    let unpaidMortgage = 0;
    let shortfall = 0;
    let finalTax = taxWithDue;
    let nonregGains = 0;

    if (allocation) {
      contributions.tfsa = roundCent(allocation.contributions.tfsa);
      contributions.rrsp = roundCent(directRrsp + allocation.contributions.rrsp);
      contributions.nonreg = roundCent(allocation.contributions.nonreg);
      contributionsCash = roundCent(allocation.contributions.cash ?? 0);
      mortgagePrepay = roundCent(allocation.amounts.mortgage);
      cashBalance = roundCent(allocation.cash);
      // A cash step without a named destination is reported as an idle-cash deposit.
      if (contributionsCash > 0 && !hasNamedCash) {
        cashBalance = roundCent(cashBalance + contributionsCash);
      }
    } else {
      // ---- Deficit branch: withdraw in `withdrawalOrder`, grossing RRSP draws for tax
      let need = obligation - cash;
      // The opening cash balance is fungible with this year's income and is fully
      // consumed whenever total cash is below the year's obligation.
      cashBalance = 0;
      for (const type of withdrawalOrder) {
        if (need <= 0) break;
        const available = Math.max(0, sumType(accounts, type) - (withdrawals[type] ?? 0));
        if (available === 0) continue;
        const taxBeforeDraw = finalTax.total;
        if (type === "rrsp" || type === "nonreg") {
          // Both taxable branches price the draw against the running liability
          // (mandatory/proactive RRSP draws and gains realized earlier in the order).
          const gainOnDraw = (draw: number) =>
            type === "nonreg" ? (draw >= available ? available - nonregBook : draw * (1 - nonregBook / available)) : 0;
          const taxAfterDraw = (draw: number) =>
            taxForYear(
              incomeAfterWithdrawals(withdrawals.rrsp + (type === "rrsp" ? draw : 0), nonregGains + gainOnDraw(draw)),
            );
          const { draw, netProceeds } = solveTaxableWithdrawal({
            need,
            available,
            taxBefore: taxBeforeDraw,
            taxAfter: (gross) => taxAfterDraw(gross).total,
          });
          finalTax = taxAfterDraw(draw);
          if (type === "rrsp") {
            withdrawals.rrsp += draw;
          } else {
            const realizedGain = gainOnDraw(draw);
            nonregGains += realizedGain;
            nonregBook = Math.max(0, nonregBook - (draw - realizedGain));
            withdrawals.nonreg += draw;
          }
          need -= netProceeds;
        } else {
          // TFSA and named-cash draws: neither carries tax in v1 (cash principal is
          // never taxed; cash interest was already taxed at the year's opening).
          const take = Math.min(available, need);
          withdrawals[type] = (withdrawals[type] ?? 0) + take;
          need -= take;
        }
      }
      shortfall = Math.max(0, roundCent(need));
      // After tax, fund the mortgage before living expenses (validated plans
      // have no negative expenses).
      unpaidMortgage = Math.min(mortgageCash, Math.max(0, need - expenses));
    }
    // First projection year with no entered NOA limit: warn only when the empty room, not a lack of surplus or
    // eligible accounts, is what kept an RRSP deposit out (D13).
    if (age === startAge && (plan.rrspDeductionLimit ?? 0) === 0 && contributions.rrsp === 0) {
      const requestedEmployment =
        eligibleRrspAccounts.length > 0 &&
        contributionRequests.some(({ setup }) => setup.personal.value > 0 || setup.company.value > 0);
      const requestedByPolicy = (allocationWithFreeRoom?.contributions.rrsp ?? 0) > 0;
      if (requestedEmployment || requestedByPolicy) {
        warnings.push(
          "No RRSP deposit landed this year because your RRSP deduction limit is $0. Enter the RRSP deduction limit from your latest CRA Notice of Assessment under Savings to allow RRSP deposits.",
        );
      }
    }
    // Book contributions and sale proceeds at par; growth is unrealized and leaves ACB unchanged.
    nonregBook += contributions.nonreg;
    if (contributionsCash > 0) contributions.cash = contributionsCash;

    // ---- 5b. Apply withdrawals, then the accepted savings deposits.
    applyFlows(
      accounts,
      withdrawals,
      {
        ...contributions,
        rrsp: roundCent(contributions.rrsp - directRrsp),
      },
      accountDetails,
      legacyMatch,
      eligibleRrspAccounts,
      rrifMinimums,
      allocation?.targeted ?? [],
    );
    for (const { account, personal, company, match } of employmentDeposits.deposits) {
      const detail = accountDetails.get(account)!;
      const amount = roundCent(personal + company + match);
      account.balance = roundCent(account.balance + amount);
      detail.contributions = roundCent(detail.contributions + amount);
      if (personal > 0) detail.employmentRrspPersonal = roundCent((detail.employmentRrspPersonal ?? 0) + personal);
      if (company > 0) detail.employerRrspContribution = roundCent((detail.employerRrspContribution ?? 0) + company);
      if (match > 0) detail.employerRrspMatch = roundCent((detail.employerRrspMatch ?? 0) + match);
    }

    // ---- 6. Growth on post-flow balances, each account at its own mix.
    // Non-reg market value grows; ACB changes only through deposits/withdrawals.
    // Cash accounts are skipped: they earn their fixed interestRate, credited at
    // the year's opening, and never follow the market return series (any mode).
    for (const a of accounts) {
      if (a.type === "cash" || a.mix === undefined) continue;
      a.balance = roundCent(
        Math.max(0, a.balance * (1 + a.mix.equity * r.equity + a.mix.bond * r.bond + a.mix.cash * r.cash)),
      );
    }
    const nonregMarketPost = sumType(accounts, "nonreg");
    nonregBook = nonregMarketPost === 0 ? 0 : roundCent(nonregBook);

    // Assets: sold this year -> zero; otherwise they appreciate at year end.
    let homeValue = 0;
    let otherAssetValue = 0;
    for (const asset of assetStates) {
      if (assetSales.has(asset)) {
        asset.sellEvent = undefined;
        asset.value = 0;
      } else {
        asset.value = roundCent(asset.value * (1 + asset.appreciationRate));
      }
      if (asset.kind === "primary-home") homeValue += asset.value;
      else otherAssetValue += asset.value;
    }

    // Restore unpaid installments at year-end so they accrue interest from the next year.
    const debtEnd = Math.max(0, mres.endBalance + unpaidMortgage - mortgagePrepay);
    debtBalance = debtEnd;
    const reportedUnpaidMortgage = roundCent(unpaidMortgage);

    // ---- Rooms roll to next year. The opening deduction limit already includes prior-year accrual.
    tfsaRoom = roundCent(
      Math.max(
        0,
        tfsaRoomNextYear(
          { room: roundCent(tfsaRoom - contributions.tfsa), currentAge: age },
          withdrawals.tfsa,
          tables,
          age + 1 >= tables.tfsa.roomStartAge,
        ),
      ),
    );
    const earnedIncome = roundCent(employment + employerContribution + employerMatch);
    const nextYearRoom = age <= 71 ? Math.min(tables.rrsp.incomeRate * earnedIncome, tables.rrsp.annualLimit) : 0;
    rrspRoom = roundCent(Math.max(0, roomRr - contributions.rrsp) + nextYearRoom);
    priorEarnedIncome = earnedIncome;

    // ---- 7. Final tax figures + marginal rate (numeric derivative per $100)
    const taxPlus = taxForYear(incomeAfterWithdrawals(withdrawals.rrsp + 100, nonregGains));
    const marginalRate = roundCent4((taxPlus.total - finalTax.total) / 100);

    const netWorth = roundCent(
      sumType(accounts, "tfsa") +
        sumType(accounts, "rrsp") +
        sumType(accounts, "nonreg") +
        sumType(accounts, "cash") +
        cashBalance +
        homeValue -
        debtEnd +
        otherAssetValue,
    );

    const namedCash = accounts.filter((a) => a.type === "cash");
    reportBalances(accounts, accountDetails, "closingBalance");
    const saleAmounts = reportCents([...assetSales.values()], reportedSaleProceeds);
    [...assetSales.keys()].forEach((asset, index) => assetSales.set(asset, saleAmounts[index]!));
    const assetBreakdown: NonNullable<YearResult["assetBreakdown"]> = assetStates.map((asset) => {
      const proceeds = assetSales.get(asset);
      return {
        id: asset.id,
        ...(asset.name === undefined ? {} : { name: asset.name }),
        kind: asset.kind,
        closingBalance: roundCent(asset.value),
        ...(proceeds === undefined ? {} : { sale: { proceeds, destination: saleDestination } }),
      };
    });
    const year: YearResult = {
      age,
      income: {
        employment,
        cpp: roundCent(cpp),
        oas: roundCent(oas),
        gis: roundCent(gis),
        other: roundCent(otherPlan + employerContribution + employerMatch),
      },
      // Optional cash fields are ABSENT (not 0) for plans without cash activity,
      // so legacy saved plans keep their exact result shapes.
      ...(cashInterest > 0 ? { cashInterest } : {}),
      ...(taxRefund > 0 ? { taxRefund } : {}),
      ...(plannedRrspDraw > 0 ? { plannedRrspDraw: roundCent(plannedRrspDraw) } : {}),
      payroll,
      taxableIncome: roundCent(finalTax.taxable),
      tax: {
        federal: roundCent(finalTax.federal),
        provincial: roundCent(finalTax.provincial),
        surtax: roundCent(finalTax.surtax),
        oasClawback: roundCent(finalTax.oasClawback),
        ontarioHealthPremium: roundCent(finalTax.ontarioHealthPremium),
        ontarioTaxReduction: roundCent(finalTax.ontarioTaxReduction),
        ontarioLift: roundCent(finalTax.ontarioLift),
        total: roundCent(finalTax.total),
        marginalRate,
      },
      withdrawals: {
        tfsa: roundCent(withdrawals.tfsa),
        rrsp: roundCent(withdrawals.rrsp),
        nonreg: roundCent(withdrawals.nonreg),
        ...(withdrawals.cash ? { cash: roundCent(withdrawals.cash) } : {}),
      },
      contributions: {
        tfsa: roundCent(contributions.tfsa),
        rrsp: roundCent(contributions.rrsp),
        nonreg: roundCent(contributions.nonreg),
        ...(contributions.cash ? { cash: roundCent(contributions.cash) } : {}),
      },
      savings: {
        tfsa: roundCent(contributions.tfsa),
        rrsp: roundCent(contributions.rrsp),
        nonreg: roundCent(contributions.nonreg),
        ...(contributions.cash ? { cash: roundCent(contributions.cash) } : {}),
        mortgage: roundCent(mortgagePrepay),
      },
      expenses: roundCent(expenses),
      rrifMinimumWithdrawal: roundCent(rrifDue),
      expenseBreakdown,
      accountBreakdown: [...accountDetails.values()],
      incomeBreakdown,
      assetBreakdown,
      ...(debt
        ? {
            mortgageBreakdown: {
              id: debt.id,
              openingBalance: roundCent(mortgageOpeningBalance),
              closingBalance: roundCent(debtEnd),
              scheduledPayment: roundCent(mortgageCash),
              ...(reportedUnpaidMortgage > 0 ? { unpaidPayment: reportedUnpaidMortgage } : {}),
              prepayment: roundCent(mortgagePrepay),
            },
          }
        : {}),
      cashflow: {
        scheduledMortgagePayment: roundCent(mortgageCash),
        openingIdleCash: roundCent(openingIdleCash),
        closingIdleCash: roundCent(cashBalance),
        assetSaleToIdleCash: roundCent(assetSaleToIdleCash),
        assetSaleToNonreg: roundCent(assetSaleToNonreg),
        employerRrspMatch: employerMatch,
        ...(mortgagePayoffFromSale > 0 ? { mortgagePayoffFromSale: roundCent(mortgagePayoffFromSale) } : {}),
        ...(employerContribution > 0 ? { employerRrspContribution: employerContribution } : {}),
        ...(personal > 0 ? { employmentRrspPersonal: personal } : {}),
        ...(blockedCompany > 0 ? { blockedEmployerRrspContribution: blockedCompany } : {}),
        cashContributionsToIdleCash: hasNamedCash ? 0 : contributionsCash,
      },
      shortfall: roundCent(shortfall),
      balances: {
        tfsa: roundBal(accounts, "tfsa"),
        rrsp: roundBal(accounts, "rrsp"),
        nonreg: roundBal(accounts, "nonreg"),
        // The floating idle-cash pool plus every named cash account, counted once.
        cash: roundCent(cashBalance + roundBal(accounts, "cash")),
        home: roundCent(homeValue),
        otherAssets: roundCent(otherAssetValue),
        debt: roundCent(debtEnd),
      },
      ...(namedCash.length > 0
        ? {
            cashAccounts: namedCash.map((a) => ({
              id: a.id,
              ...(a.name === undefined ? {} : { name: a.name }),
              balance: accountDetails.get(a)!.closingBalance,
            })),
          }
        : {}),
      netWorth,
      tfsaRoom,
      rrspRoom,
      events,
      warnings,
    };

    if (shortfall > 0) {
      if (failureAge === undefined) failureAge = age;
      if (age >= scenario.retirementAge) postRetirementShortfall = true;
      if (shortfall > worstShortfall) {
        worstShortfall = shortfall;
        worstShortfallAge = age;
      }
    }
    years.push(year);
    prevWithdrawals = { tfsa: year.withdrawals.tfsa, rrsp: year.withdrawals.rrsp, nonreg: year.withdrawals.nonreg };
    prevTaxableGains = taxableCapitalGain(capitalGains + nonregGains);
    prevCashInterest = cashInterest;
  }

  const finalNW = years[years.length - 1]?.netWorth ?? 0;
  return {
    years,
    summary: {
      success: finalNW >= 0 && !postRetirementShortfall,
      failureAge,
      finalNetWorth: finalNW,
      worstShortfallAge,
    },
    ...(withdrawalPlan ? { withdrawalPlan } : {}),
  };
}

/**
 * Applies each flow using the original balance weights. Capture the applied dollars
 * and weights before growth and before the next flow changes account balances.
 */
function distributeAccountFlow(
  accounts: AccountState[],
  type: AccountType,
  total: number,
  withdraw: boolean,
  eligibleRrspAccounts?: AccountState[],
) {
  if (total === 0) return [];
  const list =
    type === "rrsp" && eligibleRrspAccounts !== undefined
      ? eligibleRrspAccounts
      : accounts.filter((a) => a.type === type);
  if (list.length === 0) return [];
  const sum = list.reduce((s, a) => s + a.balance, 0);
  if (sum <= 0) {
    if (withdraw) return [];
    const account = list[0]!;
    account.balance += total;
    return [{ account, amount: total, weight: 1 }];
  }
  return list.map((account) => {
    const weight = account.balance / sum;
    const share = weight * total;
    const amount = withdraw ? Math.min(share, account.balance) : share;
    account.balance += withdraw ? -amount : amount;
    return { account, amount, weight };
  });
}

function drawRrsp(accounts: AccountState[], total: number, minimums: Map<AccountState, number>) {
  const taken = new Map<AccountState, number>();
  let remaining = total;
  for (const [account, minimum] of minimums) {
    const amount = Math.min(minimum, account.balance, remaining);
    account.balance -= amount;
    remaining -= amount;
    taken.set(account, amount);
  }
  for (const { account, amount } of distributeAccountFlow(accounts, "rrsp", remaining, true)) {
    taken.set(account, (taken.get(account) ?? 0) + amount);
  }
  return accounts.filter((a) => taken.has(a)).map((account) => ({ account, amount: taken.get(account)! }));
}

function applyFlows(
  accounts: AccountState[],
  withdrawals: YearResult["withdrawals"],
  contributions: YearResult["contributions"],
  details: Map<AccountState, AccountDetail>,
  employerMatch: number,
  eligibleRrspAccounts: AccountState[],
  rrifMinimums: Map<AccountState, number>,
  targeted: TargetedDeposit[],
): void {
  for (const type of accountTypes) {
    const withdrawal = withdrawals[type] ?? 0;
    // Withdrawals are applied before this type's deposits. RRSP draws first take each converted
    // account's own minimum, then spread any discretionary excess pro rata over the balances left.
    const draws =
      type === "rrsp"
        ? drawRrsp(accounts, withdrawal, rrifMinimums)
        : distributeAccountFlow(accounts, type, withdrawal, true);
    // A capped draw can debit less than the requested aggregate after rounding.
    const appliedDraw = draws.reduce((sum, { amount }) => sum + amount, 0);
    const drawAmounts = reportCents(
      draws.map(({ amount }) => amount),
      appliedDraw,
    );
    draws.forEach(({ account }, index) => {
      details.get(account)!.withdrawals = drawAmounts[index]!;
    });

    // Deposits from steps naming an account land there; only the rest is spread by balance.
    const direct = targeted.filter((deposit) => deposit.type === type);
    const directTotal = direct.reduce((sum, { amount }) => sum + amount, 0);
    const directMatch = direct.reduce((sum, { match }) => sum + match, 0);
    const contribution = roundCent((contributions[type] ?? 0) - directTotal);
    const deposits = distributeAccountFlow(
      accounts,
      type,
      contribution,
      false,
      type === "rrsp" ? eligibleRrspAccounts : undefined,
    );
    const match = type === "rrsp" ? roundCent(employerMatch - directMatch) : 0;
    const gross = reportCents(
      deposits.map(({ amount }) => amount),
      contribution,
    );
    const matches =
      match === 0
        ? []
        : reportCents(
            deposits.map(({ weight }) => weight * match),
            match,
            gross,
          );
    deposits.forEach(({ account }, index) => {
      const detail = details.get(account)!;
      const accountMatch = matches[index] ?? 0;
      detail.contributions = gross[index]!;
      if (accountMatch !== 0) detail.employerRrspMatch = accountMatch;
    });
    for (const { accountId, amount, match: depositMatch } of direct) {
      const account = accounts.find((candidate) => candidate.id === accountId)!;
      const detail = details.get(account)!;
      account.balance += amount;
      detail.contributions = roundCent(detail.contributions + amount);
      if (depositMatch !== 0) detail.employerRrspMatch = roundCent((detail.employerRrspMatch ?? 0) + depositMatch);
    }
  }
}

interface EmploymentDepositRequest {
  setup: EmploymentContribution;
  baseSalary: number;
  grossPay: number;
  name: string;
}

function settleEmploymentDeposits(
  requests: EmploymentDepositRequest[],
  accounts: AccountState[],
  room: number,
  netWages: (personal: number, company: number) => number,
  warnings: string[],
  eligibleAccountIds: Set<string>,
) {
  const amountFor = (rule: { mode: string; value: number }, base: number) =>
    rule.mode === "fixed" ? rule.value : roundCent(Math.max(0, base) * rule.value);
  const deposits: { account: AccountState; personal: number; company: number; match: number }[] = [];
  let personal = 0;
  let company = 0;
  let match = 0;
  let blockedCompany = 0;

  const eligible = requests.flatMap(({ setup, baseSalary, grossPay, name }) => {
    const requestedPersonal = amountFor(setup.personal, baseSalary);
    const rate = setup.company.mode === "match" ? setup.company.value : 0;
    const requestedCompany = setup.company.mode === "match" ? 0 : amountFor(setup.company, baseSalary);
    const destinations = accounts.filter((account) => account.id === setup.accountId);
    const account =
      destinations.length === 1 && destinations[0]?.type === "rrsp" && eligibleAccountIds.has(destinations[0].id)
        ? destinations[0]
        : undefined;
    const convertedDestination =
      destinations.length === 1 && destinations[0]?.type === "rrsp" && !eligibleAccountIds.has(destinations[0].id);
    if (!account)
      warnings.push(
        convertedDestination
          ? `${name}: employment RRSP deposits were blocked by RRSP age eligibility because the selected account has converted.`
          : `${name}: choose an existing RRSP destination with a unique account identifier for employment contributions.`,
      );
    if (setup.recovery)
      warnings.push(`${name}: review the previous capped company contribution in Income before deposits can resume.`);
    if (setup.recovery) return [];
    if (!account) {
      blockedCompany += requestedCompany;
      return [];
    }

    const landed = Math.min(requestedCompany, Math.max(0, Math.floor(room * 100 + 1e-8) / 100));
    room -= landed;
    company = roundCent(company + landed);
    const deposit = { account, personal: 0, company: landed, match: 0 };
    deposits.push(deposit);
    return [
      { deposit, name, rate, requestedPersonal, grossPay, unlandedCompany: roundCent(requestedCompany - landed) },
    ];
  });

  for (const { deposit, name, rate, requestedPersonal, grossPay, unlandedCompany } of eligible) {
    const limit = matchedDeposit(Math.min(requestedPersonal, Math.max(0, grossPay)), room, rate, Infinity);
    const fits = (cents: number) => {
      const totalPersonal = roundCent(personal + cents / 100);
      const trialMatch = Math.round(cents * rate) / 100;
      return totalPersonal <= netWages(totalPersonal, roundCent(company + match + trialMatch)) + 1e-8;
    };
    let high = Math.round(limit.employee * 100);
    let low = high === 0 || fits(high) ? high : 0;
    while (low < high) {
      const middle = low + Math.ceil((high - low) / 2);
      if (fits(middle)) low = middle;
      else high = middle - 1;
    }
    deposit.personal = low / 100;
    deposit.match = Math.round(low * rate) / 100;
    personal = roundCent(personal + deposit.personal);
    match = roundCent(match + deposit.match);
    room -= deposit.personal + deposit.match;
    const unlandedPersonal = roundCent(requestedPersonal - deposit.personal);
    blockedCompany += unlandedCompany;
    if (unlandedPersonal > 0 || unlandedCompany > 0) {
      warnings.push(
        `${name}: employment RRSP deposits were limited by RRSP age eligibility, available room or net wages (personal $${unlandedPersonal.toFixed(2)}, company $${unlandedCompany.toFixed(2)} unfilled).`,
      );
    }
  }

  return { deposits, personal, company, match, blockedCompany: roundCent(blockedCompany) };
}
