import { describe, expect, it } from "vitest";
import { requiredNumber } from "./fields";

describe("requiredNumber", () => {
  it.each([
    ["1200", 1200],
    ["-3.5", -3.5],
    [".5", 0.5],
    ["1e5", 100000],
  ])("accepts %s", (raw, expected) => {
    const errors: string[] = [];
    expect(requiredNumber(raw, "Amount", errors)).toBe(expected);
    expect(errors).toEqual([]);
  });

  it.each(["1.2.3", "0x10", "Infinity", "1e", "e5", "1e5e5"])("rejects %s", (raw) => {
    const errors: string[] = [];
    requiredNumber(raw, "Amount", errors);
    expect(errors).toEqual(["Amount must be a finite number."]);
  });
});
