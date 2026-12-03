import { cppOasData, estimateCpp, estimateOas, type CppEstimateInput, type OasEstimateInput } from "../../src";

const cppOptions = { currentYear: 2026 };

const cppInput: CppEstimateInput = {
  birthYear: 1961,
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
  cpi: 0,
};

describe("CPP and OAS estimates against published 2026 amounts", () => {
  it("has a complete YMPE history, valid YAMPE ceilings, and all four phase-in years", () => {
    const ympeYears = Object.keys(cppOasData.ympe).map(Number);
    const lastYmpeYear = Math.max(...ympeYears);
    expect(lastYmpeYear).toBeGreaterThanOrEqual(2027);
    expect(ympeYears).toEqual(Array.from({ length: lastYmpeYear - 1966 + 1 }, (_, index) => 1966 + index));
    for (const [year, yampe] of Object.entries(cppOasData.yampe)) {
      expect(yampe).toBeGreaterThanOrEqual(cppOasData.ympe[Number(year)]!);
    }
    expect(Object.keys(cppOasData.firstAdditionalPhaseIn).map(Number)).toEqual([2019, 2020, 2021, 2022]);
  });

  it("estimates the January 2026 age-65 CPP maximum within two cents per month", () => {
    const history = Object.entries(cppOasData.ympe)
      .map(([year, ympe]) => ({ year: Number(year), pensionableEarnings: cppOasData.yampe[Number(year)] ?? ympe }))
      .filter(({ year }) => year >= 1979 && year < 2026);
    expect(cppOasData.cppMaxAt65Monthly).toEqual({ year: 2026, amount: 1_507.65 });

    const estimate = estimateCpp({ ...cppInput, history }, cppOasData, cppOptions);
    expect(Math.abs(estimate.monthlyAtStart - cppOasData.cppMaxAt65Monthly.amount)).toBeLessThanOrEqual(0.02);
    expect(estimate.monthlyTodayDollars).toBe(estimate.monthlyAtStart);

    // Even recorded earnings later in 2026 are outside a January 2026 pension's contributory period.
    const withStartYearEarnings = [...history, { year: 2026, pensionableEarnings: 120_000 }];
    expect(estimateCpp({ ...cppInput, history: withStartYearEarnings }, cppOasData, cppOptions)).toEqual(estimate);
  });

  it("returns no CPP pension with zero contributory earnings", () => {
    expect(estimateCpp(cppInput, cppOasData, cppOptions)).toMatchObject({
      monthlyAtStart: 0,
      annualAtStart: 0,
      monthlyTodayDollars: 0,
      components: { base: 0, firstAdditional: 0, secondAdditional: 0 },
    });
  });

  it("pays $762.50 a month at 65 with 40 years of qualifying residence", () => {
    expect(estimateOas(oasInput, cppOasData)).toMatchObject({
      eligible: true,
      residenceFraction: 1,
      monthlyAtStart: 762.5,
      annualAtStart: 9_150,
      monthlyAt75: 838.75,
    });
  });

  it("defers the published OAS maximum to age 70 and compounds 2% CPI for five years", () => {
    expect(estimateOas({ ...oasInput, startAge: 70, cpi: 0.02 }, cppOasData)).toMatchObject({
      monthlyAtStart: 1_144.93,
      annualAtStart: 13_739.16,
      monthlyAt75: 1_390.51,
    });
  });

  it("pays 50% with 20 years of residence", () => {
    expect(estimateOas({ ...oasInput, residenceYearsAt65: 20 }, cppOasData)).toMatchObject({
      eligible: true,
      residenceFraction: 0.5,
      monthlyAtStart: 381.25,
    });
  });

  it("returns no OAS at 65 with nine years of residence in Canada", () => {
    expect(estimateOas({ ...oasInput, residenceYearsAt65: 9 }, cppOasData)).toMatchObject({
      eligible: false,
      monthlyAtStart: 0,
      annualAtStart: 0,
      monthlyAt75: 0,
    });
  });
});
