import json from "../../data/benefits/cpp-oas.json";

export const SECOND_ADDITIONAL_START = 2024; // CPP Act s. 49.2.
const YAMPE_PERCENT_OF_YMPE = 114; // CPP Act s. 18.1(1)(b).
const YAMPE_ROUNDING_INCREMENT = 100; // CPP Act s. 18.1(2).

export interface CppOasData {
  checkedOn: string;
  ybe: number;
  ympe: Record<number, number>;
  yampe: Record<number, number>;
  eiMie: Record<number, number>;
  cppBaseRate: Record<number, number>;
  cppFirstAdditionalRate: Record<number, number>;
  eiRate: Record<number, number>;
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

function valueForYear(series: Record<number, number>, year: number): number {
  const published = series[year];
  if (published !== undefined) return published;
  const years = Object.keys(series).map(Number);
  const last = Math.max(...years);
  const first = Math.min(...years);
  return series[year > last ? last : first] as number;
}

/**
 * Payroll ceilings for a calendar year: the published YMPE, YAMPE and EI maximum insurable
 * earnings. Years after the last published entry hold that entry flat (the projection has no
 * wage-growth input; CPP Act s. 18(3) never lets the YMPE fall); years before the first
 * published entry use the first one. YMPE and EI MIE series start earlier than YAMPE (2024),
 * so each series falls back independently.
 */
export function payrollCeilingsFor(
  year: number,
  data: CppOasData = cppOasData,
): { ympe: number; yampe: number; eiMie: number } {
  return {
    ympe: valueForYear(data.ympe, year),
    yampe: valueForYear(data.yampe, year),
    eiMie: valueForYear(data.eiMie, year),
  };
}

/**
 * Employee payroll rates for a calendar year: CPP base, CPP first additional and EI. Published
 * values are used by year; years after the last published entry hold it flat, years before the
 * first use the first. The CPP2 rate (4%), the basic exemption and the EI refund limit stay in
 * the base tax table.
 */
export function payrollRatesFor(
  year: number,
  data: CppOasData = cppOasData,
): { cppBaseRate: number; cppFirstAdditionalRate: number; eiRate: number } {
  return {
    cppBaseRate: valueForYear(data.cppBaseRate, year),
    cppFirstAdditionalRate: valueForYear(data.cppFirstAdditionalRate, year),
    eiRate: valueForYear(data.eiRate, year),
  };
}
