import { describe, expect, it } from "vitest";
import { DEFAULT_SCENARIO_BASE } from "../domain/defaults";
import { resolveScenario } from "../domain/scenario";
import { runScenario } from "../domain/run";
import { parsePlanFile } from "../storage/exportImport";
import type { YearResult } from "@retire-plan/engine";
import knownDivergencesText from "../../../../tools/scenario-validator/known-divergences.json?raw";

const fixtureFiles = import.meta.glob<string>("../../../../tools/scenario-validator/fixtures/*.json", {
  eager: true,
  import: "default",
  query: "?raw",
});
const expectedFiles = import.meta.glob<string>("../../../../tools/scenario-validator/expected/*.json", {
  eager: true,
  import: "default",
  query: "?raw",
});

type Divergence = { fixture: string; field: string; ages: number[]; reason: string; maxDelta: number };
type ExpectedYear = {
  age: number;
  income: Record<string, number>;
  taxRefund: number;
  cashflow?: Record<string, number>;
  payroll: { total: unknown };
  taxableIncome: number;
  tax: Record<string, number>;
  withdrawals: Record<string, number>;
  contributions: Record<string, number>;
  rrifMinimumWithdrawal: number;
  expenses: number;
  shortfall: number;
  balances: Record<string, number>;
  netWorth: number;
  tfsaRoom: number;
  rrspRoom: number;
};
type ExpectedFile = {
  scenario?: { id?: string; name?: string };
  years: ExpectedYear[];
  summary: { success: boolean; failureAge?: number | null; finalNetWorth: number };
};

// The measured engine/Python difference over all fixtures is a few cents (rounding inside the iterated
// solvers), (max about 0.06 on balances and net worth, where cent errors accumulate), so 0.10 passes while still catching sub-dollar errors in OHP, LIFT and GIS.
const MONEY_TOLERANCE = 0.1;

const moneyFields = [
  "income.employment",
  "income.cpp",
  "income.oas",
  "income.gis",
  "income.other",
  "taxRefund",
  "payroll.total",
  "taxableIncome",
  "tax.federal",
  "tax.provincial",
  "tax.surtax",
  "tax.oasClawback",
  "tax.ontarioHealthPremium",
  "tax.ontarioTaxReduction",
  "tax.ontarioLift",
  "cashflow.mortgagePayoffFromSale",
  "tax.total",
  "tax.marginalRate",
  "withdrawals.tfsa",
  "withdrawals.rrsp",
  "withdrawals.nonreg",
  "withdrawals.cash",
  "contributions.tfsa",
  "contributions.rrsp",
  "contributions.nonreg",
  "contributions.cash",
  "rrifMinimumWithdrawal",
  "expenses",
  "shortfall",
  "balances.tfsa",
  "balances.rrsp",
  "balances.nonreg",
  "balances.cash",
  "balances.home",
  "balances.debt",
  "balances.otherAssets",
  "netWorth",
  "tfsaRoom",
  "rrspRoom",
] as const;

function readJson<T>(source: string): T {
  return JSON.parse(source) as T;
}

function getPath(value: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((current, part) => {
    if (typeof current !== "object" || current === null) return undefined;
    return (current as Record<string, unknown>)[part];
  }, value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function withinTolerance(expected: unknown, actual: unknown, tolerance: number): boolean {
  return isFiniteNumber(expected) && isFiniteNumber(actual) && Math.abs(expected - actual) <= tolerance;
}

function assertUniqueAges(ages: readonly number[], label: string): void {
  const seen = new Set<number>();
  const duplicates = new Set<number>();
  for (const age of ages) {
    if (seen.has(age)) duplicates.add(age);
    else seen.add(age);
  }
  if (duplicates.size > 0) {
    throw new Error(`${label} contains duplicate ages: ${[...duplicates].join(", ")}`);
  }
}

const rawKnownDivergences = readJson<unknown>(knownDivergencesText);
const knownDivergences: unknown[] = Array.isArray(rawKnownDivergences) ? rawKnownDivergences : [];
const fixtureEntries = Object.entries(fixtureFiles).map(
  ([path, content]) => [path.split("/").at(-1)!, content] as const,
);
const fixtureContent = new Map(fixtureEntries);
const manifest = readJson<{ scenarioByFixture: Record<string, string | null> }>(
  fixtureContent.get("manifest.json") ?? "{}",
);
const scenarioByFixture = manifest.scenarioByFixture;
const fixtureNames = fixtureEntries
  .map(([name]) => name)
  .filter((name) => name.endsWith(".json") && name !== "manifest.json" && !name.endsWith(".planned-draws.json"))
  .sort();
const fixtures = Object.keys(scenarioByFixture)
  .filter((name) => name.endsWith(".json"))
  .sort();
const knownDivergenceFields: Set<string> = new Set([...moneyFields, "plannedRrspDraw", "summary.finalNetWorth"]);
const consumedDivergences = new Set<number>();

function validateKnownDivergences(value: unknown): string[] {
  if (!Array.isArray(value)) return ["known-divergences.json must contain an array"];
  return value.flatMap((entry, index) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return [`entry ${index} must be an object`];
    }
    const candidate = entry as Record<string, unknown>;
    const errors: string[] = [];
    if (typeof candidate.fixture !== "string" || !fixtures.includes(candidate.fixture)) {
      errors.push(`entry ${index} fixture must name a listed fixture`);
    }
    if (typeof candidate.field !== "string" || !knownDivergenceFields.has(candidate.field)) {
      errors.push(`entry ${index} field must name a compared numeric field`);
    }
    if (
      !Array.isArray(candidate.ages) ||
      candidate.ages.length === 0 ||
      candidate.ages.some((age) => !Number.isInteger(age) || (age as number) < 0)
    ) {
      errors.push(`entry ${index} ages must be a non-empty list of explicit non-negative integers`);
    }
    if (typeof candidate.reason !== "string" || candidate.reason.trim().length === 0) {
      errors.push(`entry ${index} reason must be a non-empty string`);
    }
    if (!isFiniteNumber(candidate.maxDelta) || candidate.maxDelta < 0) {
      errors.push(`entry ${index} maxDelta must be a finite non-negative number`);
    }
    return errors;
  });
}

function divergenceFor(fixture: string, field: string, age: number, delta: number) {
  for (const [index, value] of knownDivergences.entries()) {
    if (!isDivergence(value)) continue;
    if (value.fixture === fixture && value.field === field && value.ages.includes(age) && delta <= value.maxDelta) {
      return { entry: value, index };
    }
  }
  return undefined;
}

function isDivergence(value: unknown): value is Divergence {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.fixture === "string" &&
    typeof candidate.field === "string" &&
    Array.isArray(candidate.ages) &&
    candidate.ages.length > 0 &&
    candidate.ages.every((age) => Number.isInteger(age) && (age as number) >= 0) &&
    typeof candidate.reason === "string" &&
    candidate.reason.trim().length > 0 &&
    isFiniteNumber(candidate.maxDelta) &&
    candidate.maxDelta >= 0
  );
}

function actualYearSubset(year: YearResult): ExpectedYear {
  return {
    age: year.age,
    income: {
      employment: year.income.employment,
      cpp: year.income.cpp,
      oas: year.income.oas,
      gis: year.income.gis,
      other: year.income.other,
    },
    taxRefund: year.taxRefund === undefined ? 0 : year.taxRefund,
    payroll: { total: year.payroll === undefined ? 0 : year.payroll?.total },
    cashflow: { mortgagePayoffFromSale: year.cashflow?.mortgagePayoffFromSale ?? 0 },
    taxableIncome: year.taxableIncome,
    tax: {
      federal: year.tax.federal,
      provincial: year.tax.provincial,
      surtax: year.tax.surtax,
      oasClawback: year.tax.oasClawback,
      ontarioHealthPremium: year.tax.ontarioHealthPremium ?? 0,
      ontarioTaxReduction: year.tax.ontarioTaxReduction ?? 0,
      ontarioLift: year.tax.ontarioLift ?? 0,
      total: year.tax.total,
      marginalRate: year.tax.marginalRate,
    },
    withdrawals: {
      tfsa: year.withdrawals.tfsa,
      rrsp: year.withdrawals.rrsp,
      nonreg: year.withdrawals.nonreg,
      cash: year.withdrawals.cash === undefined ? 0 : year.withdrawals.cash,
    },
    contributions: {
      tfsa: year.contributions.tfsa,
      rrsp: year.contributions.rrsp,
      nonreg: year.contributions.nonreg,
      cash: year.contributions.cash === undefined ? 0 : year.contributions.cash,
    },
    rrifMinimumWithdrawal: year.rrifMinimumWithdrawal === undefined ? 0 : year.rrifMinimumWithdrawal,
    expenses: year.expenses,
    shortfall: year.shortfall,
    balances: {
      tfsa: year.balances.tfsa,
      rrsp: year.balances.rrsp,
      nonreg: year.balances.nonreg,
      cash: year.balances.cash,
      home: year.balances.home,
      debt: year.balances.debt,
      otherAssets: year.balances.otherAssets === undefined ? 0 : year.balances.otherAssets,
    },
    netWorth: year.netWorth,
    tfsaRoom: year.tfsaRoom,
    rrspRoom: year.rrspRoom,
  };
}

describe("scenario validator platform regression", () => {
  it("manifest covers exactly the available fixture files", () => {
    expect(fixtureNames.length).toBeGreaterThan(0);
    expect(fixtures).toEqual(fixtureNames);
  });

  it("known divergences have explicit, bounded, valid entries", () => {
    expect(validateKnownDivergences(rawKnownDivergences)).toEqual([]);
  });

  for (const fixtureName of fixtures) {
    it(`${fixtureName} matches the clean-room expected output`, () => {
      const inputContent = fixtureContent.get(fixtureName);
      if (!inputContent) throw new Error(`${fixtureName} is listed in manifest.json but the fixture was not found`);
      const input = readJson<unknown>(inputContent);
      const imported = parsePlanFile(input);
      expect(imported.ok, `${fixtureName} must pass the real export/import and migration path`).toBe(true);
      if (!imported.ok) throw new Error(imported.errors.join("\n"));

      const selected = scenarioByFixture[fixtureName];
      const delta =
        selected === null
          ? null
          : imported.workspace.scenarios.find((scenario) => scenario.id === selected || scenario.name === selected);
      if (selected !== null && !delta)
        throw new Error(`${fixtureName}: scenario ${selected} is not present in the export`);

      const scenario = resolveScenario(delta ?? null, imported.workspace.baseScenario ?? DEFAULT_SCENARIO_BASE);
      expect(scenario.simMode, `${fixtureName} must use deterministic mode`).toBe("deterministic");
      const actual = runScenario(imported.workspace.plan, scenario).result;
      const expectedContent = Object.entries(expectedFiles).find(([path]) => path.endsWith(`/${fixtureName}`))?.[1];
      if (!expectedContent) {
        throw new Error(
          `Missing expected output for ${fixtureName}. Generate it with: cd tools/scenario-validator && python3 -m validator check --write`,
        );
      }
      const expected = readJson<ExpectedFile>(expectedContent);
      expect(expected.scenario?.id, `${fixtureName} expected output scenario id`).toBe(scenario.id);

      assertUniqueAges(
        expected.years.map((year) => year.age),
        `${fixtureName} expected years`,
      );
      const expectedByAge = new Map(expected.years.map((year) => [year.age, year]));
      const actualYears = actual.years;
      assertUniqueAges(
        actualYears.map((year) => year.age),
        `${fixtureName} engine years`,
      );
      const actualByAge = new Map(actualYears.map((year) => [year.age, actualYearSubset(year)]));
      const diffs: { age: number; field: string; expected: unknown; actual: unknown; allowed?: string }[] = [];
      const allowed: typeof diffs = [];

      if (expectedByAge.size !== actualByAge.size) {
        diffs.push({
          age: Math.min(...[...expectedByAge.keys(), ...actualByAge.keys()]),
          field: "years.length",
          expected: expectedByAge.size,
          actual: actualByAge.size,
        });
      }

      for (const expectedYear of expected.years) {
        const age = expectedYear.age;
        const actualYear = actualByAge.get(age);
        if (!actualYear) {
          diffs.push({ age, field: "year", expected: "present", actual: "missing" });
          continue;
        }
        for (const field of moneyFields) {
          const want = getPath(expectedYear, field);
          const got = getPath(actualYear, field);
          const tolerance = field === "tax.marginalRate" ? 1e-4 : MONEY_TOLERANCE;
          if (!withinTolerance(want, got, tolerance)) {
            const entry = { age, field, expected: want, actual: got };
            const delta = isFiniteNumber(want) && isFiniteNumber(got) ? Math.abs(want - got) : Number.POSITIVE_INFINITY;
            const exemption = divergenceFor(fixtureName, field, age, delta);
            if (exemption) {
              consumedDivergences.add(exemption.index);
              allowed.push({ ...entry, allowed: exemption.entry.reason });
            } else {
              diffs.push(entry);
            }
          }
        }
      }

      const summaryChecks = [
        { field: "summary.success", expected: expected.summary.success, actual: actual.summary.success },
        {
          field: "summary.failureAge",
          expected: expected.summary.failureAge ?? null,
          actual: actual.summary.failureAge ?? null,
        },
      ];
      for (const check of summaryChecks) {
        if (check.expected !== check.actual) {
          const entry = { age: -1, ...check };
          diffs.push(entry);
        }
      }
      if (!withinTolerance(expected.summary.finalNetWorth, actual.summary.finalNetWorth, 1.0)) {
        const entry = {
          age: actual.years.at(-1)?.age ?? -1,
          field: "summary.finalNetWorth",
          expected: expected.summary.finalNetWorth,
          actual: actual.summary.finalNetWorth,
        };
        const delta =
          isFiniteNumber(entry.expected) && isFiniteNumber(entry.actual)
            ? Math.abs(entry.expected - entry.actual)
            : Number.POSITIVE_INFINITY;
        const exemption = divergenceFor(fixtureName, entry.field, entry.age, delta);
        if (exemption) {
          consumedDivergences.add(exemption.index);
          allowed.push({ ...entry, allowed: exemption.entry.reason });
        } else {
          diffs.push(entry);
        }
      }

      if (fixtureName === "08-tax-minimizing.json") {
        const plannedContent = Object.entries(fixtureFiles).find(([path]) =>
          path.endsWith("/08-tax-minimizing.planned-draws.json"),
        )?.[1];
        if (!plannedContent) throw new Error("Missing fixtures/08-tax-minimizing.planned-draws.json");
        const planned = readJson<Record<string, number>>(plannedContent);
        const expectedDraws = new Map(Object.entries(planned).map(([age, amount]) => [Number(age), amount]));
        for (const year of actual.years) {
          const want = expectedDraws.get(year.age) ?? 0;
          const plannedRrspDraw = (year as typeof year & { plannedRrspDraw?: number }).plannedRrspDraw;
          const got = plannedRrspDraw === undefined ? 0 : plannedRrspDraw;
          if (!withinTolerance(want, got, 0.01)) {
            const entry = { age: year.age, field: "plannedRrspDraw", expected: want, actual: got };
            const exemption = divergenceFor(fixtureName, entry.field, entry.age, Math.abs(want - got));
            if (exemption) {
              consumedDivergences.add(exemption.index);
              allowed.push({ ...entry, allowed: exemption.entry.reason });
            } else {
              diffs.push(entry);
            }
          }
        }
        for (const age of expectedDraws.keys()) {
          if (!actualByAge.has(age)) {
            const entry = { age, field: "plannedRrspDraw", expected: expectedDraws.get(age), actual: "missing year" };
            diffs.push(entry);
          }
        }
      }

      for (const entry of allowed) {
        console.warn(
          `[known divergence] ${fixtureName} age ${entry.age} ${entry.field}: expected ${entry.expected}, actual ${entry.actual} (${entry.allowed})`,
        );
      }

      const details = diffs
        .slice(0, 20)
        .map((entry) => `age ${entry.age} ${entry.field}: expected ${entry.expected}, actual ${entry.actual}`)
        .join("\n");
      expect(diffs, `${fixtureName}: first divergent (age, field) and up to 20 differences:\n${details}`).toHaveLength(
        0,
      );
    });
  }

  it("uses every known divergence entry", () => {
    const unused = knownDivergences.filter((_, index) => !consumedDivergences.has(index));
    expect(unused).toEqual([]);
  });

  it("treats missing or non-finite comparison values as mismatches", () => {
    const invalidValues: unknown[] = [
      undefined,
      null,
      "0",
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ];
    for (const invalid of invalidValues) {
      expect(withinTolerance(0, invalid, 1)).toBe(false);
      expect(withinTolerance(invalid, 0, 1)).toBe(false);
    }
    expect(withinTolerance(0, 0, 1)).toBe(true);
  });

  it("rejects duplicate ages before comparison maps are built", () => {
    expect(() => assertUniqueAges([40, 41, 40], "expected years")).toThrow(
      "expected years contains duplicate ages: 40",
    );
    expect(() => assertUniqueAges([40, 41, 41], "engine years")).toThrow("engine years contains duplicate ages: 41");
  });
});
