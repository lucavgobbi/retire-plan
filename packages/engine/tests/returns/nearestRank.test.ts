import { describe, expect, it } from "vitest";
import { nearestRankIndex, percentile } from "../../src/returns/nearestRank";

describe("percentile (nearest-rank, shared by the Monte Carlo and historical runners)", () => {
  it("returns the ceil(p × n)-th order statistic of a sorted array", () => {
    const sorted = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    expect(percentile(sorted, 0.1)).toBe(10);
    expect(percentile(sorted, 0.5)).toBe(50);
    expect(percentile(sorted, 0.9)).toBe(90);
    expect(percentile(sorted, 1)).toBe(100);
  });

  it("agrees with nearestRankIndex for small sets", () => {
    for (const n of [1, 2, 3]) {
      const sorted = Array.from({ length: n }, (_, i) => (i + 1) * 100);
      for (const p of [0.1, 0.5, 0.9]) {
        expect(percentile(sorted, p)).toBe(sorted[nearestRankIndex(p, n)]);
      }
    }
  });

  it("throws on an empty set instead of returning undefined", () => {
    expect(() => percentile([], 0.5)).toThrow(/empty set/);
  });
});
