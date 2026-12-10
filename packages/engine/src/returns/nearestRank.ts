/** Zero-based index of the nearest-rank p-quantile (ceil(p × n) − 1) in a sorted array of length n. */
export function nearestRankIndex(p: number, n: number): number {
  return Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1));
}

/** Nearest-rank p-quantile of a SORTED array. Throws on an empty array: there is no quantile to report. */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) {
    throw new Error("percentile: cannot take a quantile of an empty set.");
  }
  return sorted[nearestRankIndex(p, sorted.length)]!;
}
