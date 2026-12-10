export interface TaxableWithdrawalRequest {
  /** Net cash still needed after tax. Must be positive. */
  need: number;
  /** Largest gross amount the account can supply. */
  available: number;
  /** Total tax on the year's running position before this draw. */
  taxBefore: number;
  /** Total tax on the running position after drawing `gross` from this account. */
  taxAfter: (gross: number) => number;
}

export interface TaxableWithdrawal {
  /** Gross amount to withdraw, in whole cents unless the balance itself is not. */
  draw: number;
  /** Cash left after the draw's own incremental tax. */
  netProceeds: number;
}

/** Float noise allowance when comparing proceeds with the need (far below a cent). */
const EPSILON = 1e-7;

/**
 * Prices a taxable withdrawal: the smallest cent-denominated gross draw whose
 * proceeds, after its own incremental tax, cover `need`. When even the full
 * balance cannot, the whole balance is drawn and the caller carries the residual.
 *
 * Net proceeds never decrease as the gross draw grows (marginal tax stays below
 * 100%, and a realized loss only reduces tax on earlier gains), so a bisection
 * over whole cents finds the answer. Used by both the RRSP and non-registered
 * branches so they share one convergence and residual rule; callers keep their
 * own per-account bookkeeping (basis, realized gains) outside.
 */
export function solveTaxableWithdrawal({
  need,
  available,
  taxBefore,
  taxAfter,
}: TaxableWithdrawalRequest): TaxableWithdrawal {
  const net = (gross: number): number => gross - (taxAfter(gross) - taxBefore);
  const covers = (gross: number): boolean => net(gross) + EPSILON >= need;
  const draw = (cents: number): number => Math.min(available, cents / 100);

  if (!covers(available)) return { draw: available, netProceeds: net(available) };

  let low = 0;
  let high = Math.ceil(available * 100 - 1e-9);
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (covers(draw(middle))) high = middle;
    else low = middle + 1;
  }
  const gross = draw(high);
  return { draw: gross, netProceeds: net(gross) };
}
