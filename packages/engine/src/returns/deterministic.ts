import { MAX_END_AGE } from "../types";
import type { ReturnSeries, Scenario } from "../types";

/**
 * The deterministic leg of the return series: every year returns exactly the
 * scenario's `returnAssumptions`. Ages run startAge..endAge inclusive — one
 * `years` entry per simulated year.
 */
export function buildDeterministicReturns(
  assumptions: Scenario["returnAssumptions"],
  startAge: number,
  endAge: number,
): ReturnSeries {
  if (!Number.isSafeInteger(endAge) || endAge > MAX_END_AGE) {
    throw new Error(`buildDeterministicReturns: endAge must be a whole number of at most ${MAX_END_AGE}.`);
  }
  const years: ReturnSeries["years"] = [];
  for (let age = startAge; age <= endAge; age++) {
    years.push({ age, equity: assumptions.equity, bond: assumptions.bond, cash: assumptions.cash });
  }
  return { years };
}
