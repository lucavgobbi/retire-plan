import taxData from "../../data/tax/ca-2026.json";
import { oasClawback } from "../tax/oasClawback";
import { applyIndexation, loadTables } from "../tax/tables";
import type { CppOasData } from "./cppOasData";

const MONTHS_PER_YEAR = 12;
const MIN_START_AGE = 65; // OAS Act s. 3(1)–(2).
const MAX_START_AGE = 70; // OAS Act s. 7.1(4)(b) caps deferral at 70.
const INCREASED_PENSION_AGE = 75; // OAS Act s. 7.1(5)–(6).
const MIN_RESIDENCE_IN_CANADA = 10; // OAS Act s. 3(2)(b).
const MIN_RESIDENCE_ABROAD = 20; // OAS Act s. 3(2)(b).
const FULL_PENSION_RESIDENCE_YEARS = 40; // OAS Act s. 3(1)(c)(iii), (3).
const DEFERRAL_INCREASE_PER_MONTH = 0.006; // OAS Act s. 7.1(1)–(2).

export interface OasEstimateInput {
  birthYear: number;
  residenceYearsAt65: number;
  livingInCanada: boolean;
  startAge: number;
  cpi: number;
}

export interface OasEstimate {
  eligible: boolean;
  residenceFraction: number;
  monthlyAtStart: number;
  annualAtStart: number;
  monthlyAt75: number;
  notes: string[];
}

const recoveryTaxTables = loadTables(taxData);

function recoveryTablesFor(year: number) {
  return applyIndexation(recoveryTaxTables, Math.max(0, year - recoveryTaxTables.year));
}

export function oasRecoveryThresholdFor(year: number): number {
  return recoveryTablesFor(year).oas.clawbackThreshold;
}

export function oasRecoveryTaxFor(netIncome: number, year: number): number {
  return oasClawback(netIncome, recoveryTablesFor(year));
}

function roundCent(amount: number): number {
  return Math.round(amount * 100) / 100;
}

export function estimateOas(
  input: OasEstimateInput,
  data: CppOasData,
  { currentYear = new Date().getFullYear() }: { currentYear?: number } = {},
): OasEstimate {
  const { birthYear, residenceYearsAt65, livingInCanada, startAge, cpi } = input;
  if (!Number.isInteger(startAge) || startAge < MIN_START_AGE || startAge > MAX_START_AGE) {
    throw new RangeError("OAS start age must be a whole number from 65 to 70.");
  }
  if (!Number.isInteger(birthYear)) throw new RangeError("OAS birth year must be a whole year.");
  if (!Number.isFinite(cpi) || cpi <= -1) throw new RangeError("OAS CPI must be finite and greater than -100%.");
  if (!Number.isFinite(residenceYearsAt65) || residenceYearsAt65 < 0) {
    throw new RangeError("OAS residence years at age 65 must be a finite, non-negative number.");
  }

  const notes: string[] = [];
  const baseYear = Number(data.oasMaxMonthly.quarter.slice(0, 4));
  const startYear = birthYear + startAge;
  if (currentYear > baseYear) {
    notes.push(
      `The latest OAS rates in the data are from ${data.oasMaxMonthly.quarter}. Later years use the assumed CPI.`,
    );
  }
  if (startYear < currentYear && startYear < baseYear) {
    notes.push(
      `The OAS start year precedes the ${data.oasMaxMonthly.quarter} reference quarter. The estimate extrapolates the published amount using the assumed CPI.`,
    );
  }
  if (cpi < 0) notes.push("OAS uses a 0% CPI floor because payments do not decrease when the cost of living falls.");

  const minimumResidence = livingInCanada ? MIN_RESIDENCE_IN_CANADA : MIN_RESIDENCE_ABROAD;
  const yearsDeferred = startAge - MIN_START_AGE;
  const residenceAt65 = Math.min(FULL_PENSION_RESIDENCE_YEARS, residenceYearsAt65);
  // OAS Act s. 3(3)–(4) uses only complete years of residence for the pension fraction.
  const wholeYearsAt65 = Math.floor(residenceAt65);
  const residenceAtStart = Math.min(
    FULL_PENSION_RESIDENCE_YEARS,
    wholeYearsAt65 + (livingInCanada ? yearsDeferred : 0),
  );
  const startResidenceFraction = residenceAtStart / FULL_PENSION_RESIDENCE_YEARS;
  if (residenceAtStart < minimumResidence) {
    notes.push(
      `OAS requires ${minimumResidence} years of Canadian residence after age 18 ${livingInCanada ? "while living in Canada" : "when living abroad"}.`,
    );
    return {
      eligible: false,
      residenceFraction: startResidenceFraction,
      monthlyAtStart: 0,
      annualAtStart: 0,
      monthlyAt75: 0,
      notes,
    };
  }

  // OAS Act s. 7.1(3) uses the largest of the deferred partial, deferred full, and residence-at-start amounts.
  const yearsUntilEligible = Math.max(0, minimumResidence - residenceAt65);
  const eligibleFraction = Math.max(minimumResidence, wholeYearsAt65) / FULL_PENSION_RESIDENCE_YEARS;
  const deferralFactor = (years: number) => 1 + years * MONTHS_PER_YEAR * DEFERRAL_INCREASE_PER_MONTH;
  const candidates = [
    {
      residenceFraction: eligibleFraction,
      paymentFactor: eligibleFraction * deferralFactor(yearsDeferred - yearsUntilEligible),
    },
    { residenceFraction: startResidenceFraction, paymentFactor: startResidenceFraction },
  ];
  if (residenceAtStart === FULL_PENSION_RESIDENCE_YEARS) {
    // Fractional residence can qualify someone for a full pension soon after age 65, making this candidate the highest.
    const yearsDeferredAfterFull = yearsDeferred - (FULL_PENSION_RESIDENCE_YEARS - residenceAt65);
    candidates.push({ residenceFraction: 1, paymentFactor: deferralFactor(yearsDeferredAfterFull) });
  }
  const { residenceFraction, paymentFactor } = candidates.reduce((best, option) =>
    option.paymentFactor > best.paymentFactor ? option : best,
  );

  const indexForAge = (age: number) => (1 + Math.max(0, cpi)) ** (birthYear + age - baseYear);
  const monthlyAtStart = roundCent(data.oasMaxMonthly.age65to74 * paymentFactor * indexForAge(startAge));
  if (yearsDeferred > 0) notes.push("The Guaranteed Income Supplement is unavailable while OAS is deferred.");
  return {
    eligible: true,
    residenceFraction,
    monthlyAtStart,
    annualAtStart: roundCent(monthlyAtStart * MONTHS_PER_YEAR),
    monthlyAt75: roundCent(data.oasMaxMonthly.age75plus * paymentFactor * indexForAge(INCREASED_PENSION_AGE)),
    notes,
  };
}
