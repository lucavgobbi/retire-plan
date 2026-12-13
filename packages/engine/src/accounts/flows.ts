import type { AccountType, DebtPlan, SavingsPolicyStep, YearResult } from "../types";

export interface AllocateSurplusInput {
  amount: number;
  policy: SavingsPolicyStep[];
  rooms: { tfsa: number; rrsp: number };
  balances: { tfsa: number; rrsp: number; nonreg: number; debt: number };
  mortgage?: DebtPlan;
  /** Current age, used only to evaluate `untilAge` steps. When omitted, all steps execute. */
  age?: number;
}

export interface AllocateSurplusResult {
  contributions: YearResult["contributions"];
  amounts: YearResult["savings"];
  newRooms: { tfsa: number; rrsp: number };
  /** Surplus swept to non-reg because no policy step consumed it. */
  sweptToNonreg: number;
  /** Uninvested surplus retained as cash after a terminal prepayment or without non-reg. */
  cash: number;
  /** Employer money added by rrsp-match steps. */
  employerMatch: number;
  /**
   * Deposits from steps with an `accountId`, already included in `contributions`
   * (and `employerMatch`): the caller lands them in that account instead of spreading them.
   */
  targeted: TargetedDeposit[];
}

export interface TargetedDeposit {
  accountId: string;
  type: "tfsa" | "rrsp" | "nonreg" | "cash";
  /** Gross amount landed, including `match`. */
  amount: number;
  match: number;
}

export interface FundDeficitInput {
  deficit: number;
  order: AccountType[];
  /** Opening balances per type; types without balances (e.g. cash) are simply absent. */
  balances: Partial<Record<AccountType, number>>;
  rrifMinimumDue: number;
}

export interface AvailableSavingsAccounts {
  tfsa: boolean;
  rrsp: boolean;
  nonreg: boolean;
}

export interface FundDeficitResult {
  withdrawals: YearResult["withdrawals"];
  /** The mandatory RRIF minimum actually withdrawn (bounded by the RRSP balance). */
  rrifMinimumTaken: number;
  remainingShortfall: number;
}

const zeroContributions = (): YearResult["contributions"] => ({ tfsa: 0, rrsp: 0, nonreg: 0 });
const zeroAmounts = (): YearResult["savings"] => ({ tfsa: 0, rrsp: 0, nonreg: 0, mortgage: 0 });
const zeroWithdrawals = (): YearResult["withdrawals"] => ({ tfsa: 0, rrsp: 0, nonreg: 0 });

function capFor(step: SavingsPolicyStep): number {
  return step.perYearCap ?? Number.POSITIVE_INFINITY;
}

function isActive(step: SavingsPolicyStep, age: number | undefined): boolean {
  if (age === undefined) return true; // documented contract: no age argument -> untilAge steps execute
  return !(step.untilAge !== undefined && age > step.untilAge);
}

function floorCents(amount: number): number {
  return Math.floor(amount * 100 + 1e-8);
}

export function matchedDeposit(employeeLimit: number, grossLimit: number, rate: number, matchLimit: number) {
  const gross = floorCents(grossLimit);
  const employer = floorCents(matchLimit);
  const match = (employee: number) => Math.round(employee * rate);
  const fits = (employee: number) => employee + match(employee) <= gross && match(employee) <= employer;
  let high = floorCents(Math.min(employeeLimit, grossLimit));
  let low = 0;
  if (fits(high)) low = high;
  while (low < high) {
    const middle = low + Math.ceil((high - low) / 2);
    if (fits(middle)) low = middle;
    else high = middle - 1;
  }
  return { employee: low / 100, match: match(low) / 100 };
}

/**
 * Walks savings policy steps by ascending priority, allocating `amount` of
 * after-tax surplus.
 *
 * - `rrsp-match`: the employer match (`matchRate` x what lands) does NOT come out of
 *   the surplus, but both employee and employer parts consume RRSP room.
 * - `tfsa`/`rrsp` are gated by available room (`perYearCap` applies before room).
 * - `mortgage-prepay` is capped at the outstanding mortgage balance.
 * - Policy steps and the default sweep accept only whole cents.
 * - Any surplus no step consumed is swept to a non-reg account if available, otherwise held as idle cash.
 * - A step with `accountId` runs only when `targetableAccounts` maps that id to the step's account type;
 *   its deposit is also reported in `targeted`.
 * - `rooms`/`balances` are read-only inputs; the caller replays mutated balances.
 */
export function allocateSurplus(
  amount: number,
  policy: SavingsPolicyStep[],
  rooms: { tfsa: number; rrsp: number },
  balances: { tfsa: number; rrsp: number; nonreg: number; debt: number },
  mortgage?: DebtPlan,
  age?: number,
  availableAccounts: AvailableSavingsAccounts = { tfsa: true, rrsp: true, nonreg: true },
  /** Proactive draws suppress ordinary RRSP steps and limit match steps to non-draw surplus. */
  suppressOrdinaryRrsp = false,
  matchLimit = Number.POSITIVE_INFINITY,
  surplusWithoutProactiveDraw = Number.POSITIVE_INFINITY,
  /** Accounts a step may name in `accountId`, by id: unique, and for RRSPs not yet converted. */
  targetableAccounts: ReadonlyMap<string, AccountType> = new Map(),
): AllocateSurplusResult {
  const contributions = zeroContributions();
  const amountsOut = zeroAmounts();
  const newRooms = { tfsa: rooms.tfsa, rrsp: rooms.rrsp };
  // Round the annual cash budget once, before splitting it across destinations.
  const availableSurplus = Math.round(amount * 100) / 100;
  let remaining = availableSurplus;
  let employerMatch = 0;
  const steps = [...policy].sort((a, b) => a.priority - b.priority);
  let reachedPrepay = false;
  const targeted: TargetedDeposit[] = [];
  const target = (step: SavingsPolicyStep, type: TargetedDeposit["type"], amount: number, match = 0) => {
    if (step.accountId !== undefined && amount > 0) targeted.push({ accountId: step.accountId, type, amount, match });
  };

  policyLoop: for (const step of steps) {
    if (remaining <= 0) break;
    if (!isActive(step, age)) continue;
    if (
      (step.target === "tfsa" && !availableAccounts.tfsa) ||
      ((step.target === "rrsp" || step.target === "rrsp-match") && !availableAccounts.rrsp) ||
      (step.target === "nonreg" && !availableAccounts.nonreg)
    ) {
      continue;
    }
    if (step.accountId !== undefined) {
      const type = step.target === "rrsp-match" ? "rrsp" : step.target;
      if (targetableAccounts.get(step.accountId) !== type) continue;
    }

    switch (step.target) {
      case "tfsa": {
        const take = floorCents(Math.min(remaining, capFor(step), Math.max(0, newRooms.tfsa))) / 100;
        contributions.tfsa += take;
        amountsOut.tfsa += take;
        newRooms.tfsa -= take;
        remaining -= take;
        target(step, "tfsa", take);
        break;
      }
      case "rrsp":
      case "rrsp-match": {
        const rate = step.target === "rrsp-match" ? (step.matchRate ?? 0) : 0;
        if (suppressOrdinaryRrsp && rate === 0) break;
        const eligibleSurplus = Math.max(0, surplusWithoutProactiveDraw - (availableSurplus - remaining));
        const { employee, match } = matchedDeposit(
          Math.min(remaining, eligibleSurplus, capFor(step)),
          Math.max(0, newRooms.rrsp),
          rate,
          Math.max(0, matchLimit - employerMatch),
        );
        const landed = employee + match;
        if (landed === 0) break;
        contributions.rrsp += landed;
        amountsOut.rrsp += landed;
        newRooms.rrsp -= landed;
        remaining -= employee; // the employer match is additive, not surplus
        employerMatch += match;
        target(step, "rrsp", landed, match);
        break;
      }
      case "nonreg": {
        const take = floorCents(Math.min(remaining, capFor(step))) / 100;
        contributions.nonreg += take;
        amountsOut.nonreg += take;
        remaining -= take;
        target(step, "nonreg", take);
        break;
      }
      case "cash": {
        // Deliberately NOT gated on a named cash account existing: with none, the
        // caller retains the deposit as the floating idle-cash pool instead.
        const take = floorCents(Math.min(remaining, capFor(step))) / 100;
        contributions.cash = (contributions.cash ?? 0) + take;
        amountsOut.cash = (amountsOut.cash ?? 0) + take;
        remaining -= take;
        target(step, "cash", take);
        break;
      }
      case "mortgage-prepay": {
        if (!mortgage || balances.debt <= 0) break; // nothing to prepay
        reachedPrepay = true; // terminal: leftover after a prepay rests as cash
        const take = floorCents(Math.min(remaining, Math.max(0, balances.debt), capFor(step))) / 100;
        amountsOut.mortgage += take;
        remaining -= take;
        break policyLoop; // terminal: later steps would see the same pre-prepay balance
      }
    }
  }

  // Sweep any surplus no policy step consumed into non-reg so the cash-flow
  // identity (net worth change = income - spending - taxes) stays exact —
  // unless a mortgage-prepay step ran, in which case the leftover rests as
  // cash by design (prepay is terminal; the stepper books it as cash).
  let swept = 0;
  if (remaining > 0 && !reachedPrepay && availableAccounts.nonreg) {
    swept = floorCents(remaining) / 100;
    contributions.nonreg += swept;
    amountsOut.nonreg += swept;
    remaining -= swept;
  }

  return {
    contributions,
    amounts: amountsOut,
    newRooms,
    sweptToNonreg: swept,
    cash: remaining,
    employerMatch,
    targeted,
  };
}

/**
 * Funds a cash-flow deficit by withdrawing from accounts in the given order.
 *
 * - The mandatory RRIF minimum (`rrifMinimumDue`) is withdrawn FIRST and ALWAYS
 *   (bounded by the RRSP balance), counted inside `withdrawals.rrsp`.
 * - Any surplus minimum above the deficit returns to cash flow implicitly:
 *   callers net the withdrawals against the deficit when computing the year's
 *   cash flow.
 * - Never overdraws an account; each account contributes `min(balance, need)`
 *   in `order` sequence.
 * - `remainingShortfall` is what could not be raised across all accounts.
 */
export function fundDeficit(
  deficit: number,
  order: AccountType[],
  balances: Partial<Record<AccountType, number>>,
  rrifMinimumDue: number,
): FundDeficitResult {
  const withdrawals = zeroWithdrawals();
  if (deficit < 0) {
    return { withdrawals, rrifMinimumTaken: 0, remainingShortfall: 0 };
  }

  // 1) Mandatory minimum first — it is owed regardless of the deficit.
  const rrifMinimumTaken = Math.min(Math.max(0, rrifMinimumDue), Math.max(0, balances.rrsp ?? 0));
  withdrawals.rrsp += rrifMinimumTaken;

  // 2) Walk the order for the remainder, skipping what the minimum
  //    already took out of the RRSP.
  const taken: Partial<Record<AccountType, number>> = {
    tfsa: withdrawals.tfsa,
    nonreg: withdrawals.nonreg,
    rrsp: withdrawals.rrsp,
  };
  let remainingShortfall = Math.max(0, deficit - rrifMinimumTaken);
  for (const type of order) {
    if (remainingShortfall <= 0) break;
    const available = Math.max(0, (balances[type] ?? 0) - (taken[type] ?? 0));
    const take = Math.min(remainingShortfall, available);
    if (take > 0) {
      taken[type] = (taken[type] ?? 0) + take;
      withdrawals[type] = (withdrawals[type] ?? 0) + take;
      remainingShortfall -= take;
    }
  }

  return { withdrawals, rrifMinimumTaken, remainingShortfall };
}
