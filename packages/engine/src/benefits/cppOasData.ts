import json from "../../data/benefits/cpp-oas.json";

export const SECOND_ADDITIONAL_START = 2024; // CPP Act s. 49.2.
const YAMPE_PERCENT_OF_YMPE = 114; // CPP Act s. 18.1(1)(b).
const YAMPE_ROUNDING_INCREMENT = 100; // CPP Act s. 18.1(2).

export interface CppOasData {
  checkedOn: string;
  ybe: number;
  ympe: Record<number, number>;
  yampe: Record<number, number>;
  firstAdditionalPhaseIn: Record<number, number>;
  cppMaxAt65Monthly: { year: number; amount: number };
  oasMaxMonthly: { quarter: string; age65to74: number; age75plus: number };
  oasRecoveryThreshold: { incomeYear: number; amount: number };
}

export const cppOasData: CppOasData = json;

export function lastPublishedYmpeYear(data: CppOasData): number {
  return Math.max(...Object.keys(data.ympe).map(Number));
}

export function ympeFor(year: number, data: CppOasData, wageGrowth: number): number {
  const published = data.ympe[year];
  if (published !== undefined) return published;

  const lastPublishedYear = lastPublishedYmpeYear(data);
  const lastPublishedAmount = data.ympe[lastPublishedYear];
  if (lastPublishedAmount === undefined || year <= lastPublishedYear) return 0;
  return lastPublishedAmount * (1 + wageGrowth) ** (year - lastPublishedYear);
}

export function yampeFor(year: number, data: CppOasData, wageGrowth: number): number {
  const published = data.yampe[year];
  if (published !== undefined) return published;
  return yampeFromYmpe(year, ympeFor(year, data, wageGrowth));
}

export function yampeFromYmpe(year: number, ympe: number): number {
  if (year < SECOND_ADDITIONAL_START) return ympe;
  return Math.floor((ympe * YAMPE_PERCENT_OF_YMPE) / 100 / YAMPE_ROUNDING_INCREMENT) * YAMPE_ROUNDING_INCREMENT;
}
