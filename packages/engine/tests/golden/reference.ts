/**
 * INDEPENDENT reference calculator (plan Task 15). Mirrors the DOCUMENTED
 * formulas fed by the pinned sample plan for the first years of projection —
 * it shares NO arithmetic code with the engine. If the engine drifts, this
 * reference must be re-derived consciously.
 *
 * Covers only mechanics exercised in the golden years (all working-age years:
 * employment income only, deficit funded by TFSA draws, no RRIF, no policy
 * surplus, no home sale, no GIS).
 */
import type { Plan } from "../../src/types";
import type { TaxYearTables } from "../../src/tax/tables";

const rc = (x: number): number => Math.round(x * 100) / 100;

interface FedOut {
  fed: number;
  on: number;
  onSurtax: number;
  healthPremium: number;
}

/** Federal + Ontario tax on a working-age employment-only income shape. */
function incomeTax(employment: number, tables: TaxYearTables, age: number, yearOffset: number): FedOut {
  const fedFactor = tables.federal.indexationFactor ** yearOffset;
  const onFactor = tables.ontario.indexationFactor ** yearOffset;
  const fedBrackets = tables.federal.brackets.map((b) => ({ ...b, threshold: b.threshold * fedFactor }));
  const onBrackets = tables.ontario.brackets.map((b) => ({
    ...b,
    threshold: b.indexed === false ? b.threshold : b.threshold * onFactor,
  }));
  // ---- Federal: bracket tax minus non-refundable credits at the LOWEST rate.
  let fedGross = 0;
  for (const b of fedBrackets) {
    if (employment > b.threshold) {
      fedGross += (Math.min(employment, nextThreshold(fedBrackets, b.threshold)) - b.threshold) * b.rate;
    }
  }
  const creditBase = (tables.federal.basicPersonalAmount + tables.federal.employmentCreditAmount) * fedFactor;
  const fed = Math.max(0, fedGross - fedBrackets[0]!.rate * creditBase);

  // ---- Ontario: brackets, credits at its lowest rate, then the surtax ladder
  // (thresholds are dollar amounts OF basic Ontario tax).
  let onGross = 0;
  for (const b of onBrackets) {
    if (employment > b.threshold) {
      const top = nextThreshold(onBrackets, b.threshold);
      if (employment > b.threshold) onGross += (Math.min(employment, top) - b.threshold) * b.rate;
    }
  }
  const onBase = Math.max(0, onGross - onBrackets[0]!.rate * tables.ontario.basicPersonalAmount * onFactor);
  let onSurtax = 0;
  for (const s of tables.ontario.surtax) {
    const threshold = s.onTaxOverPctOfTaxable * onFactor;
    if (onBase > threshold) onSurtax += s.rate * (onBase - threshold);
  }
  const healthBand = [...tables.ontario.healthPremium.bands]
    .filter((band) => employment > band.over)
    .sort((a, b) => b.over - a.over)[0];
  const healthPremium = healthBand
    ? Math.min(healthBand.cap, healthBand.base + healthBand.rate * (employment - healthBand.over))
    : 0;
  void age;
  return { fed: rc(fed), on: rc(onBase), onSurtax: rc(onSurtax), healthPremium: rc(healthPremium) };
}

function nextThreshold(brackets: { threshold: number; rate: number }[], t: number): number {
  for (const b of brackets) if (b.threshold > t) return b.threshold;
  return Number.POSITIVE_INFINITY;
}

export interface GoldenYear {
  age: number;
  employment: number;
  expenses: number;
  taxTotal: number;
  tfsaDraw: number;
  tfsaEnd: number;
  rrspEnd: number;
  nonregEnd: number;
  homeEnd: number;
  debtEnd: number;
  netWorth: number;
}

/**
 * Runs the sample plan ages startAge..startAge+2 with the reference formulas.
 * Deficit branch only: draws from TFSA first (the only account above $0 need),
 * grows accounts at the blended 4% (0.7x5% + 0.25x2% + 0.05x0%).
 */
export function referenceGoldenYears(plan: Plan, tables: TaxYearTables, startAge: number, count: number): GoldenYear[] {
  const mortgage = plan.debts.find((d) => d.kind === "mortgage")!;
  const home = plan.assets.find((a) => a.kind === "primary-home")!;
  const salary = plan.incomes.find((i) => i.kind === "employment")!;
  const living = plan.expenses[0]!;
  const blend = 0.7 * 0.05 + 0.25 * 0.02 + 0.05 * 0; // 0.04

  const account = new Map<string, number>(plan.accounts.map((a) => [a.id, a.balance] as const));
  let debt = mortgage.balance;
  let homeValue = home.value;
  const out: GoldenYear[] = [];

  for (let age = startAge; age < startAge + count; age++) {
    const employment = rc(salary.annualAmount * Math.pow(1 + salary.raiseRate, age - salary.startAge));
    const expenses = living.annualAmount * Math.pow(1 + living.inflationRate, age - living.startAge);
    const t = incomeTax(employment, tables, age, Math.max(0, plan.profile.birthYear + age - tables.year));
    const taxTotal = rc(t.fed + t.on + t.onSurtax + t.healthPremium);

    let tfsa = account.get("tfsa")!;
    let rrsp = account.get("rrsp")!;
    let nonreg = account.get("nonreg")!;

    // Deficit: need = expenses + tax + 12 mortgage payments - employment income.
    // Mortgage: semiannual nominal compounding converted to monthly equivalent periods.
    let balance = debt;
    const periodicRate = Math.pow(1 + mortgage.rate / 2, 2 / 12) - 1;
    for (let m = 0; m < 12 && balance > 0; m++) {
      const interest = balance * periodicRate;
      const payment = Math.min(mortgage.monthlyPayment, balance + interest);
      balance = Math.max(0, balance + interest - payment);
    }
    const debtEnd = balance;
    const mortgageCash = 12 * mortgage.monthlyPayment; // no payoff year in range

    const need = expenses + taxTotal + mortgageCash - employment;
    const tfsaDraw = Math.max(0, need); // TFSA first; never dry in these years and stays < need
    tfsa -= tfsaDraw;
    tfsa = rc(tfsa * (1 + blend));
    rrsp = rc(rrsp * (1 + blend));
    nonreg = rc(nonreg * (1 + blend)); // Unrealized growth leaves ACB unchanged; no withdrawals in these pins.
    homeValue = rc(homeValue * (1 + home.appreciationRate));

    out.push({
      age,
      employment,
      expenses: rc(expenses),
      taxTotal,
      tfsaDraw: rc(tfsaDraw),
      tfsaEnd: tfsa,
      rrspEnd: rrsp,
      nonregEnd: nonreg,
      homeEnd: homeValue,
      debtEnd: rc(debtEnd),
      netWorth: rc(tfsa + rrsp + nonreg + homeValue - debtEnd),
    });
    account.set("tfsa", tfsa);
    account.set("rrsp", rrsp);
    account.set("nonreg", nonreg);
    debt = debtEnd;
  }

  void plan; // types imported for shape alignment only
  return out;
}
