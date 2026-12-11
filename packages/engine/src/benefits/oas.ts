import type { TaxYearTables } from "../tax/tables";

const OAS_INCREASE_AGE = 75; // OAS Act s. 7.1: the pension rises 10% from the month after age 75.

function roundCent(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * OAS amount payable at `age`, given `annualBase` (the 65-74 rate, the amount the user enters).
 *
 * From age 75 the pension is permanently increased by 10% (Service Canada "OAS payment
 * amounts": "In July 2022, the Old Age Security pension was permanently increased by 10%
 * for seniors aged 75 and over"). The Oct-Dec 2026 maxima confirm the ratio:
 * 838.75 / 762.50 = 1.10. The result is rounded to cents; below 75 the base is returned as is.
 */
export function oasForAge(age: number, annualBase: number, tables: TaxYearTables): number {
  if (age < OAS_INCREASE_AGE) return annualBase;
  return roundCent(annualBase * (1 + tables.oas.age75Uplift));
}
