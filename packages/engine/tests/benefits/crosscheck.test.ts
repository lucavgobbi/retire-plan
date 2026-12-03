import { cppOasData, estimateCpp, estimateOas, type CppEarningsYear } from "../../src";

const currentYear = 2026;
const cpi = 0.02;
const wageGrowth = 0.03;

function earningsHistory(startYear: number, earningsFor: (year: number) => number): CppEarningsYear[] {
  return Array.from({ length: currentYear - startYear }, (_, offset) => {
    const year = startYear + offset;
    return { year, pensionableEarnings: earningsFor(year) };
  });
}

describe("2026 CPP and OAS cross-check profiles", () => {
  const profiles: {
    name: string;
    birthYear: number;
    history: CppEarningsYear[];
    ratioOfYmpe: number;
    stopAge?: number;
    childRearing?: { childBirthYear: number }[];
    cpp: [startAge: number, monthlyAtStart: number, monthlyToday: number][];
    residenceYearsAt65: number;
    oasMonthly: number;
  }[] = [
    {
      name: "maximum earner",
      birthYear: 1961,
      history: earningsHistory(1979, (year) => cppOasData.yampe[year] ?? cppOasData.ympe[year]!),
      ratioOfYmpe: 0,
      stopAge: 65,
      cpp: [[65, 1_507.64, 1_507.64]],
      residenceYearsAt65: 40,
      oasMonthly: 762.5,
    },
    {
      name: "average earner",
      birthYear: 1966,
      history: earningsHistory(1988, (year) => cppOasData.ympe[year]! * 0.6),
      ratioOfYmpe: 0.6,
      cpp: [
        [60, 575.11, 575.11],
        [65, 1_100.28, 996.56],
        [70, 1_881.05, 1_543.12],
      ],
      residenceYearsAt65: 25,
      oasMonthly: 526.16,
    },
    {
      name: "late starter",
      birthYear: 1971,
      history: earningsHistory(2001, (year) => cppOasData.ympe[year]! * 0.5),
      ratioOfYmpe: 0.5,
      stopAge: 60,
      cpp: [[65, 835.99, 685.8]],
      residenceYearsAt65: 40,
      oasMonthly: 929.48,
    },
    {
      name: "primary caregiver with two low-earning years",
      birthYear: 1976,
      history: earningsHistory(1994, (year) => cppOasData.ympe[year]! * (year === 2009 || year === 2010 ? 0.2 : 0.8)),
      ratioOfYmpe: 0.8,
      stopAge: 65,
      childRearing: [{ childBirthYear: 2008 }],
      cpp: [[65, 2_123.54, 1_577.82]],
      residenceYearsAt65: 30,
      oasMonthly: 769.67,
    },
  ];

  it.each(profiles)(
    "$name",
    ({ birthYear, history, ratioOfYmpe, stopAge, childRearing, cpp, residenceYearsAt65, oasMonthly }) => {
      const monthlyCpp = cpp.map(([startAge]) => {
        const estimate = estimateCpp(
          {
            birthYear,
            history,
            futureEarnings: { untilAge: stopAge ?? startAge, ratioOfYmpe },
            childRearing,
            startAge,
            wageGrowth,
          },
          cppOasData,
          { currentYear, cpi },
        );
        return [startAge, estimate.monthlyAtStart, estimate.monthlyTodayDollars];
      });
      const oas = estimateOas({ birthYear, residenceYearsAt65, livingInCanada: true, startAge: 65, cpi }, cppOasData, {
        currentYear,
      });
      expect({ cpp: monthlyCpp, oasMonthly: oas.monthlyAtStart }).toEqual({ cpp, oasMonthly });
    },
  );
});
