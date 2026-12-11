import type { TaxYearTables } from "../tax/tables";

/** An RRSP converts at the end of the year its owner reaches this age unless the plan says otherwise. */
export const DEFAULT_RRIF_CONVERSION_AGE = 71;
/** Lowest conversion age the plan accepts for `rrifConversionAge`. */
export const MIN_RRIF_CONVERSION_AGE = 55;

const CAP_AGE = 95;
const FIRST_TABLE_AGE = 71;

/**
 * CRA prescribed RRIF minimum factor for the annuitant's age at January 1 of the year.
 *
 *   age <= 70  : 1 / (90 - age)   (IC78-18R7 para. 14, "under 71")
 *   71 to 94   : the CRA "All other RRIFs" table (data/tax/ca-2026.json rrif.minimumFactors)
 *   95 or more : the age-95 factor (20%)
 *
 * A fractional or negative age is a caller bug and throws.
 */
export function rrifFactor(ageAtJan1: number, tables: TaxYearTables): number {
  if (!Number.isInteger(ageAtJan1) || ageAtJan1 < 0) {
    throw new Error(`rrifFactor: age must be a non-negative integer (per the CRA schedule), got ${ageAtJan1}.`);
  }
  if (ageAtJan1 < FIRST_TABLE_AGE) return 1 / (tables.rrif.preAge71Base - ageAtJan1);

  const factors = tables.rrif.minimumFactors;
  const lookupAge = Math.min(ageAtJan1, CAP_AGE);
  const entry = factors.find((f) => f.age === lookupAge);
  if (!entry) {
    throw new Error(
      lookupAge === CAP_AGE
        ? "rrifFactor: tax tables have no age-95 RRIF factor."
        : `rrifFactor: tax tables have no RRIF factor for age ${lookupAge}; loadTables requires every age 71-95.`,
    );
  }
  return entry.factor;
}

/**
 * Minimum RRIF withdrawal for a year: the fund's value at the start of the year times the
 * prescribed factor for the age at January 1, never more than the fund itself (CRA "Receiving
 * income from a RRIF"; IC78-18R7 para. 10 and 14). The year the RRIF is established has no
 * minimum, so callers skip it (see `isRrifYear`).
 */
export function rrifMinimum(
  openingBalance: number,
  ageAtJan1: number,
  tables: TaxYearTables,
): { minimum: number; factor: number } {
  const factor = rrifFactor(ageAtJan1, tables);
  return { minimum: Math.min(openingBalance, openingBalance * factor), factor };
}

/**
 * True when the account is already an RRIF this year. `age` is the age attained in the
 * projection year; the account converts at the end of the year `age === conversionAge`, so
 * the first minimum is the following year.
 */
export function isRrifYear(age: number, conversionAge: number): boolean {
  return age > conversionAge;
}
