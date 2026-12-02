import { describe, expect, it } from "vitest";
import { deepEqual } from "./deepEqual";

describe("deepEqual", () => {
  it("compares primitives, arrays and nested objects structurally", () => {
    expect(deepEqual(1, 1)).toBe(true);
    expect(deepEqual(1, "1")).toBe(false);
    expect(deepEqual(null, undefined)).toBe(false);
    expect(deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true);
    expect(deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 3 }] })).toBe(false);
    expect(deepEqual([1, 2], [1, 2, 3])).toBe(false);
    expect(deepEqual([], {})).toBe(false);
  });

  it("ignores key order and undefined-valued keys", () => {
    expect(deepEqual({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(deepEqual({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(deepEqual({ a: 1 }, { a: 1, b: 0 })).toBe(false);
  });

  it("treats array holes as undefined, symmetrically", () => {
    // eslint-disable-next-line no-sparse-arrays
    const holey = [, 1] as unknown[];
    expect(deepEqual(holey, [undefined, 1])).toBe(true);
    expect(deepEqual([undefined, 1], holey)).toBe(true);
    // eslint-disable-next-line no-sparse-arrays
    expect(deepEqual([,] as unknown[], [1])).toBe(false);
    // eslint-disable-next-line no-sparse-arrays
    expect(deepEqual([1], [,] as unknown[])).toBe(false);
  });

  it("distinguishes undefined from null inside arrays", () => {
    expect(deepEqual([undefined], [null])).toBe(false);
    expect(deepEqual([null], [undefined])).toBe(false);
  });

  it("treats -0 and 0 as different (Object.is semantics)", () => {
    expect(deepEqual(0, -0)).toBe(false);
    expect(deepEqual([0], [-0])).toBe(false);
  });

  it("does not support Dates: they are outside the JSON-shaped domain and compare equal as plain objects", () => {
    expect(deepEqual(new Date(0), new Date(1))).toBe(true);
  });
});
