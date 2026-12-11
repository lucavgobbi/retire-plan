import { cppOasData, futureEarningsKind, oasRecoveryTaxFor, oasRecoveryThresholdFor, yampeFor } from "../../src";
import {
  adjustEarnings,
  applyChildRearingDropout,
  applyGeneralDropout,
  baseComponent,
  contributoryPeriod,
  cppClaimAgeFactor,
  estimateCpp,
  estimateCppAllAges,
  firstAdditional,
  secondAdditional,
  type CppEarningsMonth,
  type CppEstimateInput,
  type CppPensionableYear,
} from "../../src/benefits/cppEstimate";
import { ympeFor, type CppOasData } from "../../src/benefits/cppOasData";
import { estimateOas, type OasEstimateInput } from "../../src/benefits/oasEstimate";

const cppOptions = { currentYear: 2026 };

const data: CppOasData = {
  checkedOn: "2026-12-01",
  ybe: 3_500,
  ympe: { 2022: 60_000, 2023: 62_000, 2024: 64_000, 2025: 66_000, 2026: 68_000, 2027: 70_000 },
  yampe: { 2024: 68_400, 2025: 75_200, 2026: 77_500, 2027: 79_800 },
  eiMie: { 2026: 68_900, 2027: 70_800 },
  cppBaseRate: { 2026: 0.0495, 2027: 0.0475 },
  cppFirstAdditionalRate: { 2026: 0.01, 2027: 0.01 },
  eiRate: { 2026: 0.0163, 2027: 0.0164 },
  firstAdditionalPhaseIn: { 2019: 0.15, 2020: 0.3, 2021: 0.5, 2022: 0.75 },
  cppMaxAt65Monthly: { year: 2026, amount: 1_500 },
  oasMaxMonthly: { quarter: "2026-Q4", age65to74: 800, age75plus: 880 },
  oasRecoveryThreshold: { incomeYear: 2026, amount: 95_000 },
};

const cppInput: CppEstimateInput = {
  birthYear: 1962,
  history: [],
  futureEarnings: { untilAge: 65, annual: 0 },
  startAge: 65,
  wageGrowth: 0.03,
};

const oasInput: OasEstimateInput = {
  birthYear: 1961,
  residenceYearsAt65: 40,
  livingInCanada: true,
  startAge: 65,
  cpi: 0.02,
};

function baseMonths(count: number, year: number, earnings: number): CppEarningsMonth[] {
  return Array.from({ length: count }, () => ({ year, earnings }));
}

function enhancementYear(year: number, pensionableEarnings: number): CppPensionableYear[] {
  return Array.from({ length: 12 }, () => ({ year, pensionableEarnings, ympe: 60_000, yampe: 68_000 }));
}

describe("CPP estimators", () => {
  it.each([
    [60, 0.64],
    [65, 1],
    [70, 1.42],
  ])("adjusts the claim age of %i", (age, factor) => {
    expect(cppClaimAgeFactor(age)).toBeCloseTo(factor);
  });

  it("counts contributory months from the later of age 18 or 1966 until the January start", () => {
    const regular = contributoryPeriod(1961, 65);
    expect(regular).toHaveLength(47 * 12);
    expect(regular.slice(0, 13)).toEqual([...Array<number>(12).fill(1979), 1980]);
    expect(regular.at(-1)).toBe(2025);
    expect(contributoryPeriod(1930, 65)[0]).toBe(1966);
    expect(contributoryPeriod(1961, 75).at(-1)).toBe(2030);
  });

  it("uses published YMPE first and compounds wage growth after the last published year", () => {
    expect(ympeFor(2027, data, 0.03)).toBe(70_000);
    expect(ympeFor(2029, data, 0.03)).toBeCloseTo(74_263);
  });

  it("caps and indexes base earnings to MPEA before converting to months", () => {
    expect(adjustEarnings(30_000, 60_000, 72_000)).toBe(3_000);
    expect(adjustEarnings(80_000, 60_000, 72_000)).toBe(6_000);
    const estimate = estimateCpp(
      { ...cppInput, history: [{ year: 2022, pensionableEarnings: 60_000 }] },
      data,
      cppOptions,
    );
    // 2023–2027 average is $66,000, with one maximum contribution year and 468 counted months.
    expect(estimate.components.base).toBe(35.26);
  });

  it("rounds the general drop-out up and respects the 120-month floor", () => {
    const months = [...baseMonths(20, 2020, 0), ...baseMonths(125, 2021, 100)];
    expect(applyGeneralDropout(months)).toEqual(baseMonths(120, 2021, 100));
    expect(applyGeneralDropout(baseMonths(300, 2022, 100))).toHaveLength(249);
    expect(applyGeneralDropout(baseMonths(301, 2022, 100))).toHaveLength(249);
    expect(applyGeneralDropout(baseMonths(119, 2022, 100))).toHaveLength(119);
    expect(months).toHaveLength(145);
  });

  it.each([
    [477, 82],
    [564, 96],
  ])("drops %i months at the statutory rate", (months, dropped) => {
    // CPP Act s. 48(4)(a) rounds each fractional month up.
    expect(months - applyGeneralDropout(baseMonths(months, 2022, 100)).length).toBe(dropped);
  });

  it("drops only below-average child-rearing months and keeps at least 120 months", () => {
    const regular = baseMonths(120, 2015, 200);
    const months = [...regular, ...baseMonths(12, 2016, 0), ...baseMonths(12, 2022, 400), ...baseMonths(12, 2023, 0)];
    expect(applyChildRearingDropout(months, [2016, 2016])).toEqual([
      ...regular,
      ...baseMonths(12, 2022, 400),
      ...baseMonths(12, 2023, 0),
    ]);
    expect(applyChildRearingDropout([...baseMonths(119, 2015, 200), ...baseMonths(12, 2016, 0)], [2016])).toHaveLength(
      120,
    );
    expect(applyChildRearingDropout(baseMonths(132, 2016, 200), [2016])).toHaveLength(132);
  });

  it("uses at least 120 months to compute the base component", () => {
    expect(baseComponent(baseMonths(60, 2022, 1_200))).toBe(150);
    expect(baseComponent(baseMonths(180, 2022, 1_200))).toBe(300);
  });

  it.each([
    [2018, 0],
    [2019, 0.15],
    [2020, 0.3],
    [2021, 0.5],
    [2022, 0.75],
    [2023, 1],
  ])("uses the first additional phase-in for %i", (year, phaseIn) => {
    const benefit = firstAdditional(enhancementYear(year, 65_000), 72_000, data);
    expect(benefit).toBeCloseTo(0.0833 * (72_000 / 480) * phaseIn, 8);
  });

  it("uses the basic exemption as a threshold for the first additional component", () => {
    expect(firstAdditional(enhancementYear(2023, 3_500), 60_000, data)).toBe(0);
    expect(firstAdditional(enhancementYear(2023, 4_000), 60_000, data)).toBeCloseTo((0.0833 * 4_000) / 480, 8);
  });

  it("requires at least one contribution to benefit from child-rearing credits", () => {
    const estimate = estimateCpp(
      {
        ...cppInput,
        history: [{ year: 2022, pensionableEarnings: 3_500 }],
        childRearing: [{ childBirthYear: 2019 }],
      },
      data,
      cppOptions,
    );
    expect(estimate.monthlyAtStart).toBe(0);
  });

  it("improves the base pension and both enhancements when child-rearing covers low earnings", () => {
    const input = {
      ...cppInput,
      history: [
        { year: 2024, pensionableEarnings: 68_400 },
        { year: 2025, pensionableEarnings: 0 },
        { year: 2026, pensionableEarnings: 0 },
      ],
    };
    const standard = estimateCpp(input, data, cppOptions);
    const credited = estimateCpp({ ...input, childRearing: [{ childBirthYear: 2025 }] }, data, cppOptions);
    expect(credited.monthsDroppedChildRearing).toBe(24);
    expect(credited.components.base).toBeGreaterThan(standard.components.base);
    expect(credited.components.firstAdditional).toBeGreaterThan(standard.components.firstAdditional);
    expect(credited.components.secondAdditional).toBeGreaterThan(standard.components.secondAdditional);
  });

  it("keeps the base CPP without child exclusions when removal leaves fewer post-65 substitutions", () => {
    const input = {
      ...cppInput,
      birthYear: 1960,
      startAge: 66,
      history: Array.from({ length: 48 }, (_, index) => {
        const year = 1978 + index;
        const ratio = year < 1987 ? 0 : year === 2025 ? 0.7 : 1;
        return { year, pensionableEarnings: cppOasData.ympe[year]! * ratio };
      }),
    };
    const standard = estimateCpp(input, cppOasData, cppOptions);
    const credited = estimateCpp({ ...input, childRearing: [{ childBirthYear: 2025 }] }, cppOasData, cppOptions);
    // Removing the $0.70-per-dollar year would keep 12 zero months that the post-65 rule substitutes out.
    expect(credited.monthsDroppedChildRearing).toBe(0);
    expect(credited.components.base).toBe(standard.components.base);
    expect(credited.components.firstAdditional).toBeGreaterThan(standard.components.firstAdditional);
  });

  it.each([
    [2023, 68_000, 0],
    [2024, 59_000, 0],
    [2024, 60_000, 0],
    [2024, 64_000, 4_000],
    [2024, 70_000, 8_000],
  ])("for %i, limits CPP2 earnings of %i to the YMPE–YAMPE band", (year, earnings, band) => {
    expect(secondAdditional(enhancementYear(year, earnings), 72_000)).toBeCloseTo((0.3333 * band * 1.2) / 480, 8);
  });

  it("keeps the highest 480 months independently for each enhancement", () => {
    const months = Array.from({ length: 40 }, (_, i) => enhancementYear(2025 + i, 68_000)).flat();
    const longerPeriod = [...enhancementYear(2024, 62_000), ...months, ...enhancementYear(2065, 40_000)];
    expect(firstAdditional(longerPeriod, 72_000, data)).toBeCloseTo(0.0833 * 6_000, 8);
    expect(secondAdditional(longerPeriod, 72_000)).toBeCloseTo((0.3333 * 8_000 * 1.2) / 12, 8);
  });

  it("uses the first-tier child-rearing credit before applying the year's phase-in", () => {
    const months = [...enhancementYear(2019, 30_000), ...enhancementYear(2020, 0)];
    const credited = firstAdditional(months, 60_000, data, [2020]);
    const expectedCredit = 60_000 * ((0.5 + 2 * 0.4) / 3);
    expect(credited).toBeCloseTo(((30_000 * 0.15 + expectedCredit * 0.3) / 480) * 0.0833, 8);
  });

  it("uses actual lookback earnings for overlapping children and the higher credit in shared years", () => {
    const months = Array.from({ length: 13 }, (_, index) => {
      const year = 2019 + index;
      return enhancementYear(year, year <= 2023 ? 60_000 : 0);
    }).flat();
    const expectedCredits = 7 + 2 / 5;
    const phaseInYears = 0.15 + 0.3 + 0.5 + 0.75 + 1;
    const expected = (0.0833 * 60_000 * (phaseInYears + expectedCredits)) / 480;
    expect(firstAdditional(months, 60_000, data, [2027, 2024, 2024])).toBeCloseTo(expected, 8);
  });

  it("adds a CPP2 child-rearing credit when prior CPP2 earnings support one", () => {
    const months = [...enhancementYear(2024, 64_000), ...enhancementYear(2025, 0), ...enhancementYear(2026, 68_000)];
    const credited = secondAdditional(months, 60_000, [2025]);
    expect(credited).toBeCloseTo(((4_000 + 4_000 / 3 + 8_000) / 480) * 0.3333, 8);
  });

  it("discards low months when deferring CPP and lets work after 65 improve the base amount", () => {
    const input = { ...cppInput, startAge: 66 };
    const deferred = estimateCpp(input, data, cppOptions);
    const working = estimateCpp({ ...input, futureEarnings: { untilAge: 66, ratioOfYmpe: 1.14 } }, data, cppOptions);
    expect(deferred.monthsCounted).toBe(estimateCpp(cppInput, data, cppOptions).monthsCounted);
    expect(working.monthsCounted).toBe(deferred.monthsCounted);
    expect(working.components.base).toBeGreaterThan(deferred.components.base);
    expect(working.components.secondAdditional).toBeGreaterThan(0);
  });

  it("fills future earnings until the stop age with historical entries taking precedence", () => {
    const annual = estimateCpp({ ...cppInput, futureEarnings: { untilAge: 65, annual: 68_000 } }, data, cppOptions);
    const ratio = estimateCpp({ ...cppInput, futureEarnings: { untilAge: 65, ratioOfYmpe: 1 } }, data, cppOptions);
    expect(annual).toEqual(ratio);
    expect(annual.monthlyAtStart).toBeGreaterThan(0);
    expect(annual.annualAtStart).toBeCloseTo(annual.monthlyAtStart * 12);
    expect(annual.monthlyTodayDollars).toBeCloseTo(annual.monthlyAtStart / 1.02, 1);

    const noEarnings = estimateCpp({ ...cppInput, futureEarnings: { untilAge: 64, ratioOfYmpe: 1 } }, data, cppOptions);
    expect(noEarnings.monthlyAtStart).toBe(0);
    const historicalZero = estimateCpp(
      {
        ...cppInput,
        futureEarnings: { untilAge: 65, ratioOfYmpe: 1 },
        history: [{ year: 2026, pensionableEarnings: 0 }],
      },
      data,
      cppOptions,
    );
    expect(historicalZero.monthlyAtStart).toBe(0);
  });

  it("indexes current-dollar annual earnings alongside YMPE over multiple future years", () => {
    const input = { ...cppInput, birthYear: 1965 };
    const options = { currentYear: 2027, cpi: 0.05 };
    const annual = estimateCpp({ ...input, futureEarnings: { untilAge: 65, annual: 35_000 } }, data, options);
    const ratio = estimateCpp({ ...input, futureEarnings: { untilAge: 65, ratioOfYmpe: 0.5 } }, data, options);
    expect(annual).toEqual(ratio);
    expect(annual.monthlyAtStart).toBeGreaterThan(0);
    expect(Math.abs(annual.monthlyTodayDollars - annual.monthlyAtStart / 1.05 ** 3)).toBeLessThanOrEqual(0.01);
  });

  it("uses wage growth to project MPEA and index historical earnings to the claim year", () => {
    const input = { ...cppInput, birthYear: 1964, history: [{ year: 2024, pensionableEarnings: 64_000 }] };
    const growth = estimateCpp(input, data, cppOptions);
    const flat = estimateCpp({ ...input, wageGrowth: 0 }, data, cppOptions);
    const expectedMpea = (66_000 + 68_000 + 70_000 + 72_100 + 74_263) / 5;
    expect(growth.components.base).toBeCloseTo((expectedMpea * 0.25) / 468, 2);
    expect(growth.monthlyAtStart).toBeGreaterThan(flat.monthlyAtStart);
  });

  it.each([
    { projection: { annual: 63_000 }, earnings2024: 63_000 / 1.03 ** 2, earnings2025: 63_000 / 1.03 },
    { projection: { ratioOfYmpe: 0.9 }, earnings2024: 64_000 * 0.9, earnings2025: 66_000 * 0.9 },
  ])(
    "fills and reports missing years after the last record with $projection",
    ({ projection, earnings2024, earnings2025 }) => {
      const input = {
        ...cppInput,
        history: [{ year: 2023, pensionableEarnings: 0 }],
        futureEarnings: { untilAge: 64, ...projection },
      };
      const estimated = estimateCpp(input, data, cppOptions);
      const recorded = estimateCpp(
        {
          ...input,
          history: [
            ...input.history,
            { year: 2024, pensionableEarnings: earnings2024 },
            { year: 2025, pensionableEarnings: earnings2025 },
          ],
        },
        data,
        cppOptions,
      );
      expect(estimated.components).toEqual(recorded.components);
      expect(estimated.notes).toContain("CPP estimated missing earnings using your projection for 2024, 2025.");
      expect(recorded.notes).toEqual([
        "CPP uses whole-year January boundaries. The claim year contributes zero months.",
      ]);

      const stoppedEarly = estimateCpp(
        { ...input, futureEarnings: { ...input.futureEarnings, untilAge: 63 } },
        data,
        cppOptions,
      );
      expect(stoppedEarly.notes).toContain("CPP estimated missing earnings using your projection for 2024.");
      expect(stoppedEarly.monthlyAtStart).toBeLessThan(estimated.monthlyAtStart);
    },
  );

  it("reports when the claim precedes the benefit reference year and the YMPE table is stale", () => {
    const input = { ...cppInput, birthYear: 1960 };
    const estimate = estimateCpp(input, data, { currentYear: 2028 });
    expect(estimate.notes.join(" ")).toContain("start year precedes the 2026 benefits reference year");
    expect(estimate.notes.join(" ")).toContain("published YMPE through 2027");
    expect(estimateCpp(input, data, { currentYear: 2025 }).notes.join(" ")).not.toContain("benefits reference year");
  });

  it("explains zero historical earnings only when the contributory period includes past years", () => {
    expect(estimateCpp(cppInput, data, cppOptions).notes).toContain(
      "No earnings history. Years before 2026 count as zero.",
    );
    expect(estimateCpp({ ...cppInput, birthYear: 2008 }, data, cppOptions).notes.join(" ")).not.toContain(
      "No earnings history",
    );
  });

  it.each([{ history: [] }, { history: [{ year: 2024, pensionableEarnings: 50_000 }] }])(
    "ignores a future-dated history row without delaying earnings projections",
    ({ history }) => {
      const input = { ...cppInput, birthYear: 1981, history, futureEarnings: { untilAge: 65, ratioOfYmpe: 1 } };
      const expected = estimateCpp(input, data, cppOptions);
      const withFutureHistory = estimateCpp(
        { ...input, history: [...history, { year: 2200, pensionableEarnings: 10_000 }] },
        data,
        cppOptions,
      );
      expect(expected.monthlyAtStart).toBeGreaterThan(0);
      expect(withFutureHistory).toEqual({
        ...expected,
        notes: expect.arrayContaining([...expected.notes, "CPP ignored future-dated history years 2200."]),
      });
    },
  );

  it("discriminates future earnings by the single finite numeric variant", () => {
    const ratio = { untilAge: 65, ratioOfYmpe: 1 };
    const annual = { untilAge: 65, annual: 68_000 };
    expect(futureEarningsKind({ ...ratio, annual: undefined })).toBe("ratio");
    expect(futureEarningsKind({ ...annual, ratioOfYmpe: undefined })).toBe("annual");
    expect(futureEarningsKind({ ...ratio, annual: Infinity })).toBeNull();
    expect(futureEarningsKind({ ...ratio, ...annual })).toBeNull();
    expect(futureEarningsKind({ untilAge: 65 })).toBeNull();
    const estimate = estimateCpp({ ...cppInput, futureEarnings: ratio }, data, cppOptions);
    for (const futureEarnings of [
      { ...ratio, annual: undefined },
      { ...annual, ratioOfYmpe: undefined },
    ]) {
      expect(estimateCpp({ ...cppInput, futureEarnings }, data, cppOptions)).toEqual(estimate);
    }
  });

  it.each([-1, -2, NaN, Infinity])("rejects an invalid CPP CPI of %s", (cpi) => {
    expect(() => estimateCpp(cppInput, data, { ...cppOptions, cpi })).toThrow(
      /CPI must be finite and greater than -100%/,
    );
  });

  it("rejects non-finite wage growth, history, and projected earnings", () => {
    expect(() => estimateCpp({ ...cppInput, wageGrowth: NaN }, data, cppOptions)).toThrow(/wage growth must be finite/);
    expect(() =>
      estimateCpp({ ...cppInput, history: [{ year: 2024.5, pensionableEarnings: 5_000 }] }, data, cppOptions),
    ).toThrow(/history years must be whole years/);
    expect(() =>
      estimateCpp({ ...cppInput, history: [{ year: 2024, pensionableEarnings: NaN }] }, data, cppOptions),
    ).toThrow(/earnings for 2024 must be finite/);
    expect(() => estimateCpp({ ...cppInput, futureEarnings: { untilAge: 65, annual: NaN } }, data, cppOptions)).toThrow(
      /require one finite annual amount or YMPE ratio/,
    );
    expect(() =>
      estimateCpp({ ...cppInput, futureEarnings: { untilAge: 65, ratioOfYmpe: Infinity } }, data, cppOptions),
    ).toThrow(/require one finite annual amount or YMPE ratio/);
  });

  it("rejects invalid ages, a negative contributory span, and duplicate history years", () => {
    expect(() => estimateCpp({ ...cppInput, startAge: 59 }, data, cppOptions)).toThrow(/start age.*60 to 70/);
    expect(() => estimateCpp({ ...cppInput, startAge: 71 }, data, cppOptions)).toThrow(/start age.*60 to 70/);
    expect(() => estimateCpp({ ...cppInput, futureEarnings: { annual: 0, untilAge: 17 } }, data, cppOptions)).toThrow(
      /stop age.*18/,
    );
    expect(() => estimateCpp({ ...cppInput, birthYear: 1900 }, data, cppOptions)).toThrow(
      /claim year.*contributory period/,
    );
    const entry = { year: 2023, pensionableEarnings: 60_000 };
    expect(() => estimateCpp({ ...cppInput, history: [entry, entry] }, data, cppOptions)).toThrow(
      /duplicate year 2023/,
    );
  });

  it("clamps negative recorded and projected earnings to zero and lists the affected years", () => {
    const estimate = estimateCpp(
      {
        ...cppInput,
        history: [{ year: 2025, pensionableEarnings: -2_000 }],
        futureEarnings: { untilAge: 65, annual: -1_000 },
      },
      data,
      cppOptions,
    );
    expect(estimate.monthlyAtStart).toBe(0);
    expect(estimate.notes).toContain("CPP treated negative earnings as zero for 2025, 2026.");
  });

  it("recalculates the estimate for each claim age from 60 to 70", () => {
    const input = { ...cppInput, futureEarnings: { untilAge: 70, ratioOfYmpe: 1.14 } };
    const options = { currentYear: 2027, cpi: 0.03 };
    const estimates = estimateCppAllAges(input, data, options);
    expect(estimates.map(({ startAge }) => startAge)).toEqual([60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70]);
    expect(estimates[0]?.ageFactor).toBeCloseTo(0.64);
    expect(estimates[5]).toEqual(estimateCpp(input, data, options));
    expect(estimates[10]?.ageFactor).toBeCloseTo(1.42);
    expect(estimates[10]?.monthlyAtStart).toBeGreaterThan(estimates[5]!.monthlyAtStart);
  });

  it("skips pre-1966 comparison ages while rejecting them as individual claims", () => {
    const input = { ...cppInput, birthYear: 1903 };
    const estimates = estimateCppAllAges(input, data, cppOptions);
    expect(estimates.map(({ startAge }) => startAge)).toEqual([63, 64, 65, 66, 67, 68, 69, 70]);
    expect(estimates[0]?.ageFactor).toBe(cppClaimAgeFactor(63));
    expect(estimates[2]).toEqual(estimateCpp(input, data, cppOptions));
    expect(estimateCppAllAges({ ...input, birthYear: 1895 }, data, cppOptions)).toEqual([]);
    expect(() => estimateCpp({ ...input, startAge: 62 }, data, cppOptions)).toThrow(/claim year.*contributory period/);
  });
});

it("uses the published YAMPE or projects it with CPP2 rounding", () => {
  expect(yampeFor(2023, data, 0.03)).toBe(62_000);
  expect(yampeFor(2024, data, 0.03)).toBe(68_400);
  expect(yampeFor(2028, data, 0.03)).toBe(82_100);
});

it("uses the simulation's federal OAS recovery tax settings for the year", () => {
  expect(oasRecoveryThresholdFor(2026)).toBe(95_323);
  expect(oasRecoveryThresholdFor(2027)).toBeCloseTo(95_323 * 1.02);
  expect(oasRecoveryTaxFor(oasRecoveryThresholdFor(2027) + 10_000, 2027)).toBeCloseTo(1_500);
});

describe("OAS estimator", () => {
  it("defers by 0.6% per month and indexes the payment through age 75", () => {
    const estimate = estimateOas({ ...oasInput, startAge: 70 }, data);
    expect(estimate.monthlyAtStart).toBe(1_201.24);
    expect(estimate.annualAtStart).toBe(14_414.88);
    expect(estimate.monthlyAt75).toBe(1_458.89);
  });

  it("requires 20 years of residence when living abroad", () => {
    expect(
      estimateOas({ ...oasInput, residenceYearsAt65: 19, livingInCanada: false, startAge: 70 }, data).eligible,
    ).toBe(false);
    expect(estimateOas({ ...oasInput, residenceYearsAt65: 20, livingInCanada: false }, data)).toMatchObject({
      eligible: true,
      residenceFraction: 0.5,
      monthlyAtStart: 400,
    });
  });

  it("uses the higher value of deferral and additional residence for a partial pension", () => {
    const input = { ...oasInput, startAge: 70, cpi: 0 };
    expect(estimateOas({ ...input, residenceYearsAt65: 10 }, data)).toMatchObject({
      residenceFraction: 15 / 40,
      monthlyAtStart: 300,
    });
    expect(estimateOas({ ...input, residenceYearsAt65: 20 }, data)).toMatchObject({
      residenceFraction: 0.5,
      monthlyAtStart: 544,
    });
  });

  it("can pay the deferred full pension after reaching 40 years of residence during deferral", () => {
    const input = { ...oasInput, residenceYearsAt65: 39.9, startAge: 70, cpi: 0 };
    expect(estimateOas(input, data, cppOptions)).toMatchObject({
      residenceFraction: 1,
      monthlyAtStart: 1_082.24,
    });
  });

  it("rounds residence down to whole years for eligibility and pension amounts", () => {
    expect(estimateOas({ ...oasInput, residenceYearsAt65: 9.99 }, data).eligible).toBe(false);
    expect(estimateOas({ ...oasInput, residenceYearsAt65: 20.99 }, data)).toMatchObject({
      residenceFraction: 20 / 40,
      monthlyAtStart: 400,
    });
    expect(estimateOas({ ...oasInput, residenceYearsAt65: 13.99, startAge: 70, cpi: 0 }, data)).toMatchObject({
      residenceFraction: 18 / 40,
      monthlyAtStart: 360,
    });
    expect(estimateOas({ ...oasInput, residenceYearsAt65: 15.99, startAge: 70, cpi: 0 }, data)).toMatchObject({
      residenceFraction: 15 / 40,
      monthlyAtStart: 408,
    });
  });

  it.each([-1, NaN])("rejects an invalid residence period of %s years", (residenceYearsAt65) => {
    expect(() => estimateOas({ ...oasInput, residenceYearsAt65 }, data)).toThrow(/finite, non-negative/);
  });

  it("reports the CPI floor and extrapolation for past claim years", () => {
    const input = { ...oasInput, birthYear: 1960, cpi: -0.02 };
    const estimate = estimateOas(input, data, cppOptions);
    expect(estimate.monthlyAtStart).toBe(800);
    expect(estimate.notes.join(" ")).toContain("start year precedes the 2026-Q4 reference quarter");
    expect(estimate.notes.join(" ")).toContain("0% CPI floor");
    expect(estimateOas(input, data, { currentYear: 2025 }).notes.join(" ")).not.toContain("reference quarter");
  });

  it("reports rates as stale when the comparison year is later than the published OAS quarter", () => {
    const input = { ...oasInput, startAge: 70 };
    const estimate = estimateOas(input, data, { currentYear: 2027 });
    expect(estimate).toMatchObject({ monthlyAtStart: 1_201.24, monthlyAt75: 1_458.89 });
    expect(estimate.notes.join(" ")).toContain("latest OAS rates in the data are from 2026-Q4");
    expect(estimateOas(input, data, cppOptions).notes.join(" ")).not.toContain("latest OAS rates");
  });

  it.each([-1, -2, NaN, Infinity])("rejects an invalid OAS CPI of %s", (cpi) => {
    expect(() => estimateOas({ ...oasInput, cpi }, data, cppOptions)).toThrow(
      /CPI must be finite and greater than -100%/,
    );
  });

  it("rejects non-integer birth years and start ages", () => {
    expect(() => estimateOas({ ...oasInput, birthYear: 1961.5 }, data, cppOptions)).toThrow(
      /birth year must be a whole year/,
    );
    expect(() => estimateOas({ ...oasInput, startAge: NaN }, data, cppOptions)).toThrow(
      /start age must be a whole number/,
    );
  });
});
