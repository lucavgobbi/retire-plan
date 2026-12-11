import { describe, expect, it } from "vitest";
import tablesJson from "../../data/tax/ca-2026.json";
import { applyIndexation, loadTables, type TaxYearTables } from "../../src/tax/tables";

const tables = loadTables(tablesJson);

/** Minimal fixture with distinct per-province factors so federal/ON scaling can be told apart. */
function fixtureTables(federalFactor: number, onFactor: number): TaxYearTables {
  return {
    year: 2026,
    province: "ON",
    federal: {
      brackets: [
        { threshold: 0, rate: 0.14 },
        { threshold: 50_000, rate: 0.2 },
        { threshold: 100_000, rate: 0.3 },
        { threshold: 150_000, rate: 0.33 },
        { threshold: 200_000, rate: 0.35 },
      ],
      basicPersonalAmount: 40_000,
      basicPersonalAmountMin: 38_000,
      indexationFactor: federalFactor,
      ageCredit: { amount: 8_000, reductionThreshold: 45_000, reductionRate: 0.15 },
      employmentCreditAmount: 1_500,
      pensionIncomeCredit: { amount: 2_000, incomeThreshold: 90_000, reductionRate: 0.15 },
    },
    ontario: {
      brackets: [
        { threshold: 0, rate: 0.05 },
        { threshold: 50_000, rate: 0.09 },
      ],
      surtax: [
        { rate: 0.2, onTaxOverPctOfTaxable: 80_000 },
        { rate: 0.2, onTaxOverPctOfTaxable: 110_000 },
      ],
      basicPersonalAmount: 12_000,
      indexationFactor: onFactor,
      ageCredit: { amount: 6_000, reductionThreshold: 40_000, reductionRate: 0.15 },
      pensionIncomeCredit: { amount: 1_700 },
      taxReduction: { basicAmount: 300 },
      lift: { maxCredit: 875, employmentRate: 0.0505, reductionRate: 0.05, individualThreshold: 32_500 },
      healthPremium: { bands: [{ over: 20_000, base: 0, rate: 0.06, cap: 300 }] },
    },
    oas: { annualMax: 8_000, annualMax75Plus: 8_800, age75Uplift: 0.1, clawbackThreshold: 90_000, recoveryRate: 0.15 },
    gis: {
      annualMaxSingle: 10_000,
      taperRate: 0.5,
      exclusionEmployment: 5_000,
      exclusionEmploymentBandEnd: 15_000,
      exclusionEmploymentBandRate: 0.5,
      topUp: { annualMax: 2_000, incomeExemption: 2_000, reductionRate: 0.25 },
    },
    rrif: {
      preAge71Base: 90,
      minimumConversionAge: 55,
      maximumConversionAge: 71,
      defaultConversionAge: 71,
      minimumFactors: [
        { age: 71, factor: 0.0528 },
        { age: 72, factor: 0.054 },
        { age: 73, factor: 0.0553 },
      ],
    },
    tfsa: { annualLimit: 7_000, cumulativeRoomAsOf2026: 102_000, roomStartAge: 18 },
    rrsp: { incomeRate: 0.18, annualLimit: 33_000 },
  };
}

describe("ca-2026 tax tables schema and invariants", () => {
  it("loads as the 2026 Ontario year tables", () => {
    expect(tables.year).toBe(2026);
    expect(tables.province).toBe("ON");
  });

  it("federal brackets: sorted ascending, strictly-increasing rates, starting at 0", () => {
    expect(tables.federal.brackets[0]!.threshold).toBe(0);
    for (let i = 1; i < tables.federal.brackets.length; i++) {
      const prev = tables.federal.brackets[i - 1]!;
      const cur = tables.federal.brackets[i]!;
      expect(cur.threshold).toBeGreaterThan(prev.threshold);
      expect(cur.rate).toBeGreaterThan(prev.rate);
    }
  });

  it("ontario brackets: sorted ascending, strictly-increasing rates, starting at 0", () => {
    expect(tables.ontario.brackets[0]!.threshold).toBe(0);
    for (let i = 1; i < tables.ontario.brackets.length; i++) {
      const prev = tables.ontario.brackets[i - 1]!;
      const cur = tables.ontario.brackets[i]!;
      expect(cur.threshold).toBeGreaterThan(prev.threshold);
      expect(cur.rate).toBeGreaterThan(prev.rate);
    }
  });

  it("marks the Ontario $150,000 and $220,000 thresholds as unindexed", () => {
    // The CRA 2027 payroll tax table keeps these thresholds unchanged while indexing the lower two.
    expect(tables.ontario.brackets[3]!.indexed).toBe(false);
    expect(tables.ontario.brackets[4]!.indexed).toBe(false);
    const nextYear = applyIndexation(tables, 1);
    expect(nextYear.ontario.brackets[3]!.threshold).toBe(150_000);
    expect(nextYear.ontario.brackets[4]!.threshold).toBe(220_000);
  });

  it("pins the stable benefit and room rates", () => {
    expect(tables.gis.taperRate).toBe(0.5);
    expect(tables.oas.recoveryRate).toBe(0.15);
    expect(tables.rrsp.incomeRate).toBe(0.18);
  });

  it("pins the RRIF minimum factor schedule exactly (published values, stored as decimals)", () => {
    const expectFactor = (age: number, factor: number) => {
      const entry = tables.rrif.minimumFactors.find((f) => f.age === age);
      expect(entry).toBeDefined();
      expect(entry!.factor).toBeCloseTo(factor, 5);
    };
    expectFactor(71, 0.0528);
    expectFactor(72, 0.054);
    expectFactor(73, 0.0553);
    expectFactor(74, 0.0567);
    expectFactor(75, 0.0582);
    expectFactor(76, 0.0598);
    expectFactor(77, 0.0617);
    expectFactor(78, 0.0636);
    expectFactor(79, 0.0658);
    expectFactor(80, 0.0682);
    expectFactor(81, 0.0708);
    expectFactor(82, 0.0738);
    expectFactor(83, 0.0771);
    expectFactor(84, 0.0808);
    expectFactor(85, 0.0851);
    expectFactor(86, 0.0899);
    expectFactor(87, 0.0955);
    expectFactor(88, 0.1021);
    expectFactor(89, 0.1099);
    expectFactor(90, 0.1192);
    expectFactor(91, 0.1306);
    expectFactor(92, 0.1449);
    expectFactor(93, 0.1634);
    expectFactor(94, 0.1879);
    expectFactor(95, 0.2);
    expect(tables.rrif.minimumFactors).toHaveLength(25); // 71..95, 95 is the cap
  });

  it("RRIF factors are non-decreasing with age below the 95 cap", () => {
    const belowCap = tables.rrif.minimumFactors.filter((f) => f.age < 95);
    for (let i = 1; i < belowCap.length; i++) {
      expect(belowCap[i]!.factor).toBeGreaterThanOrEqual(belowCap[i - 1]!.factor);
    }
  });

  it("TFSA cumulative room as of 2026 is $109,000 with a $7,000 annual limit", () => {
    expect(tables.tfsa.annualLimit).toBe(7_000);
    expect(tables.tfsa.cumulativeRoomAsOf2026).toBe(109_000);
    expect(tables.tfsa.roomStartAge).toBe(18);
  });

  it("indexation factors for both jurisdictions are at least 1 (2026 table vs 2025)", () => {
    expect(tables.federal.indexationFactor).toBeGreaterThanOrEqual(1);
    expect(tables.ontario.indexationFactor).toBeGreaterThanOrEqual(1);
  });
});

describe("loadTables invariant rejections (fail fast on transposed or law-changed tables)", () => {
  const cloneTables = () => JSON.parse(JSON.stringify(tablesJson)) as typeof tablesJson;

  it("rejects a federal ladder with non-ascending thresholds", () => {
    const bad = cloneTables();
    // Swap the two top federal thresholds (181,440 / 258,482 -> out of order).
    bad.federal.brackets[3]!.threshold = 300_000;
    bad.federal.brackets[4]!.threshold = 200_000;
    expect(() => loadTables(bad)).toThrow(/federal\.brackets\[4\] threshold .*strictly ascending/i);
  });

  it("rejects a ladder with a non-increasing (equal) rate", () => {
    const bad = cloneTables();
    // Ontario tier-2 rate set equal to tier-1: 5.05%, 5.05% — not strictly increasing.
    bad.ontario.brackets[1]!.rate = bad.ontario.brackets[0]!.rate;
    expect(() => loadTables(bad)).toThrow(/ontario\.brackets\[1\] rate .* strictly greater/i);
  });

  it("rejects an RRIF schedule whose factor decreases with age below the 95 cap", () => {
    const bad = cloneTables();
    // Age 79 factor (0.0657) dropped below age 78 (0.0636) inverted -> 0.05.
    const at79 = bad.rrif.minimumFactors.findIndex((f: { age: number }) => f.age === 79);
    bad.rrif.minimumFactors[at79]!.factor = 0.05;
    expect(() => loadTables(bad)).toThrow(
      /rrif\.minimumFactors factors must be non-decreasing with age below the 95 cap/i,
    );
  });

  it("rejects an RRIF schedule with a missing intermediate age", () => {
    const bad = cloneTables();
    bad.rrif.minimumFactors = bad.rrif.minimumFactors.filter((f: { age: number }) => f.age !== 80);
    expect(() => loadTables(bad)).toThrow(/missing a row for age 80/i);
  });

  it("rejects an RRIF schedule with a missing terminal age-95 row", () => {
    const bad = cloneTables();
    bad.rrif.minimumFactors = bad.rrif.minimumFactors.filter((f: { age: number }) => f.age !== 95);
    expect(() => loadTables(bad)).toThrow(/missing a row for age 95/i);
  });

  it("rejects fractional ages, out-of-range factors and ages beyond 95", () => {
    const frac = cloneTables();
    frac.rrif.minimumFactors[0]!.age = 71.5;
    expect(() => loadTables(frac)).toThrow(/must be an integer/i);

    const badFactor = cloneTables();
    badFactor.rrif.minimumFactors[3]!.factor = 1.5;
    expect(() => loadTables(badFactor)).toThrow(/must be in \(0, 1\]/);

    const extra = cloneTables();
    extra.rrif.minimumFactors.push({ age: 96, factor: 0.2 });
    expect(() => loadTables(extra)).toThrow(/outside 71-95/i);
  });
});

describe("applyIndexation", () => {
  it("scales each jurisdiction's thresholds by its own factor, yearOffset as a power", () => {
    const fixture = fixtureTables(1.02, 1.01);
    const out = applyIndexation(fixture, 3);
    expect(out.federal.brackets[1]!.threshold).toBeCloseTo(50_000 * 1.02 ** 3, 4);
    expect(out.ontario.brackets[1]!.threshold).toBeCloseTo(50_000 * 1.01 ** 3, 4);
    // federal-only values scale with the federal factor only
    expect(out.federal.basicPersonalAmount).toBeCloseTo(40_000 * 1.02 ** 3, 4);
    expect(out.federal.basicPersonalAmountMin).toBeCloseTo(38_000 * 1.02 ** 3, 4);
    // ontario-only values scale with the Ontario factor only
    expect(out.ontario.basicPersonalAmount).toBeCloseTo(12_000 * 1.01 ** 3, 4);
    expect(out.ontario.ageCredit.amount).toBeCloseTo(6_000 * 1.01 ** 3, 4);
    expect(out.ontario.pensionIncomeCredit.amount).toBeCloseTo(1_700 * 1.01 ** 3, 4);
    expect(out.ontario.taxReduction.basicAmount).toBeCloseTo(300 * 1.01 ** 3, 4);
    expect(out.ontario.lift).toEqual(fixture.ontario.lift);
    expect(out.ontario.healthPremium).toEqual(fixture.ontario.healthPremium);
  });

  it("federal and Ontario tables do not fuse under indexation (independent scaling)", () => {
    const fixture = fixtureTables(1.02, 1.01);
    const out = applyIndexation(fixture, 3);
    // If both used one shared number these would be equal; with per-table factors they differ.
    expect(out.federal.brackets[1]!.threshold).not.toBeCloseTo(out.ontario.brackets[1]!.threshold, 0);
  });

  it("leaves rates untouched and does not compound the indexation factors themselves", () => {
    const fixture = fixtureTables(1.02, 1.01);
    const out = applyIndexation(fixture, 2);
    expect(out.federal.brackets[1]!.rate).toBe(fixture.federal.brackets[1]!.rate);
    expect(out.ontario.surtax[0]!.rate).toBe(fixture.ontario.surtax[0]!.rate);
    expect(out.federal.indexationFactor).toBe(fixture.federal.indexationFactor);
    expect(out.ontario.indexationFactor).toBe(fixture.ontario.indexationFactor);
  });

  it("indexes federal age-credit and OAS recovery threshold, while preserving the fixed pension amount", () => {
    const fixture = fixtureTables(1.02, 1.01);
    const out = applyIndexation(fixture, 2);
    expect(out.federal.ageCredit.amount).toBeCloseTo(8_000 * 1.02 ** 2, 4);
    expect(out.federal.ageCredit.reductionThreshold).toBeCloseTo(45_000 * 1.02 ** 2, 4);
    expect(out.federal.pensionIncomeCredit.amount).toBe(2_000);
    expect(out.federal.pensionIncomeCredit.incomeThreshold).toBe(90_000);
    expect(out.oas.clawbackThreshold).toBeCloseTo(90_000 * 1.02 ** 2, 4);
  });

  it("a +30-year shift is NOT identically behaved vs no shift (credit scaling compounds)", () => {
    const fixture = fixtureTables(1.02, 1.01);
    const shifted = applyIndexation(fixture, 30);
    const unshifted = applyIndexation(fixture, 0);
    // Age credit amount and threshold both drift over 30 years (1.02^30 ≈ 1.806).
    expect(shifted.federal.ageCredit.amount).toBeCloseTo(unshifted.federal.ageCredit.amount * 1.02 ** 30, 4);
    expect(shifted.federal.ageCredit.reductionThreshold).toBeCloseTo(
      unshifted.federal.ageCredit.reductionThreshold * 1.02 ** 30,
      4,
    );
    // The statutory pension income amount and unused phase-out fields stay fixed.
    expect(shifted.federal.pensionIncomeCredit).toEqual(unshifted.federal.pensionIncomeCredit);
    // And the two are genuinely different for the high-bracket case: +30y threshold pair
    // (age amount vs pension threshold) does not collapse onto the +0y values.
    expect(shifted.federal.ageCredit.reductionThreshold).not.toEqual(unshifted.federal.ageCredit.reductionThreshold);
  });

  it("indexes Ontario surtax taxable-income thresholds by the Ontario factor", () => {
    const fixture = fixtureTables(1.02, 1.01);
    const out = applyIndexation(fixture, 2);
    expect(out.ontario.surtax[0]!.onTaxOverPctOfTaxable).toBeCloseTo(80_000 * 1.01 ** 2, 4);
  });

  it("does not index limits/amounts fixed by annual announcement or statute", () => {
    const fixture = fixtureTables(1.02, 1.01);
    const out = applyIndexation(fixture, 2);
    expect(out.tfsa.annualLimit).toBe(fixture.tfsa.annualLimit);
    expect(out.tfsa.cumulativeRoomAsOf2026).toBe(fixture.tfsa.cumulativeRoomAsOf2026);
    expect(out.rrsp.annualLimit).toBe(fixture.rrsp.annualLimit);
    expect(out.oas.annualMax).toBe(fixture.oas.annualMax);
    expect(out.gis.annualMaxSingle).toBe(fixture.gis.annualMaxSingle);
    expect(out.gis.exclusionEmployment).toBe(fixture.gis.exclusionEmployment);
    expect(out.rrif.minimumFactors).toEqual(fixture.rrif.minimumFactors);
  });

  it("is deterministic: offset 0 returns thresholds unchanged", () => {
    const out = applyIndexation(fixtureTables(1.02, 1.01), 0);
    expect(out.federal.basicPersonalAmount).toBe(40_000);
    expect(out.ontario.brackets[1]!.threshold).toBe(50_000);
  });
});

describe("bundled table completeness (loadTables defaults must never apply to ca-2026.json)", () => {
  const raw = tablesJson as unknown as Record<string, Record<string, unknown>>;
  it.each([
    ["federal", ["basicPersonalAmountMin", "ageCredit", "pensionIncomeCredit"]],
    ["ontario", ["ageCredit", "pensionIncomeCredit", "taxReduction", "lift", "healthPremium"]],
    ["oas", ["annualMax75Plus", "age75Uplift"]],
    ["gis", ["exclusionEmploymentBandEnd", "exclusionEmploymentBandRate", "topUp"]],
    ["rrif", ["preAge71Base", "minimumConversionAge", "maximumConversionAge", "defaultConversionAge"]],
    ["payroll", ["cppBasicExemption", "cpp2Rate", "eiRefundEarningsLimit"]],
  ])("%s block carries every explicit key", (block, keys) => {
    for (const key of keys) expect(raw[block]![key], `${block}.${key}`).toBeDefined();
  });

  it("has the five Ontario health premium bands and the five federal brackets used by the BPA phase-down", () => {
    expect((raw.ontario!.healthPremium as { bands: unknown[] }).bands).toHaveLength(5);
    expect(tables.federal.brackets).toHaveLength(5);
    expect(tables.federal.brackets[3]!.rate).toBe(0.29);
    expect(tables.federal.brackets[4]!.rate).toBe(0.33);
  });
});
