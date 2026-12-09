/** Zero-based index of the nearest-rank p-quantile (ceil(p × n) − 1) in a sorted array of length n. */
export function nearestRankIndex(p: number, n: number): number {
  return Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1));
}
