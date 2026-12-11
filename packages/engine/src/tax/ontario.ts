import type { TaxYearTables } from "./tables";
import { progressiveGrossTax, taxableIncome, type IncomeForTax } from "./federal";

export interface OntarioTaxResult {
  /** Ontario tax on taxable income after non-refundable credits, before surtax. */
  tax: number;
  /** Ontario surtax computed on `tax` (the "basic provincial tax payable"). */
  surtax: number;
  taxReduction: number;
  lift: number;
  healthPremium: number;
  /** `tax + surtax - taxReduction - lift + healthPremium`. */
  total: number;
  /** Taxable income used. */
  taxable: number;
}

/** Ontario Health Premium by taxable-income band; these dollar bands are not indexed. */
export function ontarioHealthPremium(taxable: number, tables: TaxYearTables): number {
  if (taxable <= 0) return 0;
  const band = [...tables.ontario.healthPremium.bands]
    .sort((a, b) => a.over - b.over)
    .filter((row) => taxable > row.over)
    .at(-1);
  if (!band) return 0;
  return Math.min(band.cap, band.base + band.rate * (taxable - band.over));
}

/**
 * Ontario surtax over the ladders stored in the table. Thresholds are dollar amounts of
 * *basic Ontario tax* ($5,818 and $7,446 for 2026 — see SOURCES.md; the schema field name
 * `onTaxOverPctOfTaxable` is kept verbatim for plan compatibility). Each ladder applies its
 * rate to the excess of the base over the threshold only:
 *
 *   surtax = Σ_ladders rate_l x max(0, onBase - threshold_l)
 *
 * For 2026 that is 20% of base tax over $5,818 **plus** 36% of base tax over $7,446 — the
 * official total above tier B is 56% (it lifts the top 13.16% bracket to 20.53%), per
 * CRA Payroll Tables T4032-ON. `taxable` is accepted per the plan's pinned signature; the
 * CRA surtax base is the tax-dollar base, so it is not used by the ladder math itself.
 */
export function ontarioSurtax(onBase: number, taxable: number, tables: TaxYearTables): number {
  void taxable;
  let surtax = 0;
  for (const ladder of tables.ontario.surtax) {
    surtax += ladder.rate * Math.max(0, onBase - ladder.onTaxOverPctOfTaxable);
  }
  return surtax;
}

/**
 * Ontario tax for the year.
 *
 * Flow mirrors the ON428 ordering: progressive tax on taxable income, minus non-refundable
 * credits (lowest Ontario rate × Ontario BPA and eligible base CPP/EI), then surtax applies to
 * "basic provincial tax payable" (credits reduce the surtax base; dividend credits would
 * apply after it but are not modeled in v1 — see docs/assumptions.md when it ships).
 */
export function ontarioTax(income: IncomeForTax, tables: TaxYearTables): OntarioTaxResult {
  const taxable = taxableIncome(income);
  const brackets = tables.ontario.brackets;
  if (brackets.length === 0 || brackets[0]!.threshold !== 0) {
    throw new Error("ontario table brackets must start with a threshold-0 bracket (loadTables enforces this).");
  }
  const lowestRate = brackets[0]!.rate;
  const gross = progressiveGrossTax(taxable, brackets);
  const ageAmount =
    income.age >= 65
      ? Math.max(
          0,
          tables.ontario.ageCredit.amount -
            tables.ontario.ageCredit.reductionRate * Math.max(0, taxable - tables.ontario.ageCredit.reductionThreshold),
        )
      : 0;
  const pensionAmount = Math.min(tables.ontario.pensionIncomeCredit.amount, Math.max(0, income.pensionEligibleIncome));
  const creditable = tables.ontario.basicPersonalAmount + (income.payrollCreditAmount ?? 0) + ageAmount + pensionAmount;
  const tax = Math.max(0, gross - lowestRate * creditable);
  const surtax = ontarioSurtax(tax, taxable, tables);
  const taxBeforeReduction = tax + surtax;
  const taxReduction = Math.min(
    taxBeforeReduction,
    Math.max(0, 2 * tables.ontario.taxReduction.basicAmount - taxBeforeReduction),
  );
  const lift = Math.min(
    Math.max(
      0,
      Math.min(tables.ontario.lift.maxCredit, tables.ontario.lift.employmentRate * income.employmentIncome) -
        tables.ontario.lift.reductionRate * Math.max(0, taxable - tables.ontario.lift.individualThreshold),
    ),
    Math.max(0, taxBeforeReduction - taxReduction),
  );
  const healthPremium = ontarioHealthPremium(taxable, tables);
  return {
    tax,
    surtax,
    taxReduction,
    lift,
    healthPremium,
    total: taxBeforeReduction - taxReduction - lift + healthPremium,
    taxable,
  };
}
