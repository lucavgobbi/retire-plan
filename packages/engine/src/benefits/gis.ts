import type { TaxYearTables } from "../tax/tables";

/**
 * The year's income inputs to the GIS (Guaranteed Income Supplement) eligibility test.
 *
 * GIS counts a specific set of income (not the tax definition of income!): CPP/RRIF/RRSP
 * withdrawals, other taxable income, and employment income after the first-tier exemption.
 * TFSA withdrawals are NOT GIS income — they must not reduce GIS (Review Focus #1).
 */
export interface GisIncomeSources {
  cpp: number;
  rrspRrifWithdrawals: number;
  employmentIncome: number;
  otherTaxableIncome: number;
  tfsaWithdrawals: number;
}

const GIS_ELIGIBILITY_AGE = 65;

/**
 * Annual GIS for a single senior at `age` (spouses/couples are not modelled).
 *
 *   gisIncome I = cpp + rrspRrifWithdrawals + otherTaxableIncome + countedEmployment
 *
 * Employment (net of payroll deductions, by the caller) is partly exempt, OAS Act s. 2
 * "income" para. (b.1) and ESDC Table 5 footnote: the first $5,000 and 50% of the part
 * between $5,000 and $15,000. `tfsaWithdrawals` are not GIS income.
 *
 *   base   = max(0, (annualMaxSingle - topUp.annualMax) - taperRate x I)          (OAS Act s. 12)
 *   topUp  = max(0, topUp.annualMax - topUp.reductionRate x max(0, I - topUp.incomeExemption))
 *                                                                                   (OAS Act s. 12.1)
 *   GIS    = base + topUp, for age >= 65.
 *
 * `annualMaxSingle` is the published single maximum INCLUDING the top-up; the top-up parameters
 * are derived from the ESDC top-up cut-off (see data/tax/SOURCES.md and rules-delta J2).
 */
export function gisAnnual(age: number, income: GisIncomeSources, tables: TaxYearTables): number {
  if (age < GIS_ELIGIBILITY_AGE) return 0;
  const { annualMaxSingle, taperRate, topUp } = tables.gis;
  const gisIncome =
    income.cpp +
    income.rrspRrifWithdrawals +
    income.otherTaxableIncome +
    countedEmployment(income.employmentIncome, tables);
  const positiveIncome = Math.max(0, gisIncome);
  const base = Math.max(0, annualMaxSingle - topUp.annualMax - taperRate * positiveIncome);
  const top = Math.max(0, topUp.annualMax - topUp.reductionRate * Math.max(0, positiveIncome - topUp.incomeExemption));
  return base + top;
}

/** Employment income that counts toward GIS after the two-tier exemption. */
function countedEmployment(employment: number, tables: TaxYearTables): number {
  const { exclusionEmployment, exclusionEmploymentBandEnd, exclusionEmploymentBandRate } = tables.gis;
  const aboveFirstTier = Math.max(0, employment - exclusionEmployment);
  const bandExempt = Math.min(
    (exclusionEmploymentBandEnd - exclusionEmployment) * exclusionEmploymentBandRate,
    aboveFirstTier * exclusionEmploymentBandRate,
  );
  return aboveFirstTier - bandExempt;
}
