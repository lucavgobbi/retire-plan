/**
 * Year-independent payroll parameters from the tax table. The year-specific ceilings and rates
 * (YMPE, YAMPE, EI MIE, CPP and EI rates) live only in data/benefits/cpp-oas.json.
 */
export interface PayrollBaseTables {
  cppBasicExemption: number;
  cpp2Rate: number;
  eiRefundEarningsLimit: number;
}

/** Everything `annualPayroll` needs for one calendar year (see `payrollTablesForYear`). */
export interface PayrollTables extends PayrollBaseTables {
  cppFirstCeiling: number;
  cppSecondCeiling: number;
  cppBaseRate: number;
  cppAdditionalRate: number;
  eiInsurableCeiling: number;
  eiRate: number;
}

/**
 * TaxYearTables — the versioned CRA parameter set for one tax year (Ontario resident).
 * All rates/thresholds/limits live in JSON tables (data/tax/ca-*.json); none are hardcoded
 * in .ts. Sources for each value are recorded in data/tax/SOURCES.md.
 */
export interface TaxYearTables {
  year: number;
  province: "ON";
  federal: {
    brackets: Bracket[];
    basicPersonalAmount: number;
    basicPersonalAmountMin: number;
    indexationFactor: number;
    ageCredit: { amount: number; reductionThreshold: number; reductionRate: number };
    employmentCreditAmount: number;
    pensionIncomeCredit: { amount: number; incomeThreshold: number; reductionRate: number };
  };
  ontario: {
    brackets: Bracket[];
    surtax: { rate: number; onTaxOverPctOfTaxable: number }[];
    basicPersonalAmount: number;
    indexationFactor: number;
    ageCredit: { amount: number; reductionThreshold: number; reductionRate: number };
    pensionIncomeCredit: { amount: number };
    taxReduction: { basicAmount: number };
    lift: { maxCredit: number; employmentRate: number; reductionRate: number; individualThreshold: number };
    healthPremium: { bands: { over: number; base: number; rate: number; cap: number }[] };
  };
  /** Optional for older custom tables. Payroll projections require these values. */
  payroll?: PayrollBaseTables;
  oas: {
    annualMax: number;
    annualMax75Plus: number;
    age75Uplift: number;
    clawbackThreshold: number;
    recoveryRate: number;
  };
  gis: {
    annualMaxSingle: number;
    taperRate: number;
    exclusionEmployment: number;
    exclusionEmploymentBandEnd: number;
    exclusionEmploymentBandRate: number;
    topUp: { annualMax: number; incomeExemption: number; reductionRate: number };
  };
  rrif: {
    minimumFactors: { age: number; factor: number }[];
    preAge71Base: number;
    minimumConversionAge: number;
    maximumConversionAge: number;
    defaultConversionAge: number;
  };
  tfsa: { annualLimit: number; cumulativeRoomAsOf2026: number; roomStartAge: number };
  rrsp: { incomeRate: number; annualLimit: number };
}

export interface Bracket {
  threshold: number;
  rate: number;
  indexed?: boolean;
}

function assertObject(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`Tax tables: ${what} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function assertNumber(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Tax tables: ${what} must be a finite number.`);
  }
  return value;
}

function assertPositiveNumber(value: unknown, what: string): number {
  const n = assertNumber(value, what);
  if (n <= 0) {
    throw new Error(`Tax tables: ${what} must be positive (got ${n}).`);
  }
  return n;
}

function loadPayrollTables(value: unknown): PayrollBaseTables {
  const raw = assertObject(value, "payroll");
  const tables = {
    cppBasicExemption: assertPositiveNumber(raw.cppBasicExemption, "payroll.cppBasicExemption"),
    cpp2Rate: assertPositiveNumber(raw.cpp2Rate, "payroll.cpp2Rate"),
    eiRefundEarningsLimit: assertPositiveNumber(raw.eiRefundEarningsLimit, "payroll.eiRefundEarningsLimit"),
  };
  if (tables.cpp2Rate >= 1) {
    throw new Error("Tax tables: payroll contribution rates must be fractions below 1.");
  }
  return tables;
}

function assertArray(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`Tax tables: ${what} must be a non-empty array.`);
  }
  return value;
}

function assertBrackets(value: unknown, what: string): Bracket[] {
  return assertArray(value, what).map((entry, i) => {
    const b = assertObject(entry, `${what}[${i}]`);
    return {
      threshold: assertNumber(b.threshold, `${what}[${i}].threshold`),
      rate: assertNumber(b.rate, `${what}[${i}].rate`),
      ...(typeof b.indexed === "boolean" ? { indexed: b.indexed } : {}),
    };
  });
}

/**
 * Tier-order invariants: thresholds strictly ascending and rates strictly increasing —
 * protects against a transposed/law-changed table producing silently wrong tax math.
 */
function assertLadderSorted(brackets: Bracket[], what: string): Bracket[] {
  for (let i = 1; i < brackets.length; i++) {
    const prev = brackets[i - 1]!;
    const cur = brackets[i]!;
    if (cur.threshold <= prev.threshold) {
      throw new Error(
        `Tax tables: ${what}[${i}] threshold ${cur.threshold} must be above ${what}[${i - 1}] threshold ${prev.threshold} (strictly ascending).`,
      );
    }
    if (cur.rate <= prev.rate) {
      throw new Error(
        `Tax tables: ${what}[${i}] rate ${cur.rate} must be strictly greater than ${what}[${i - 1}] rate ${prev.rate}.`,
      );
    }
  }
  return brackets;
}

interface RrifFactor {
  age: number;
  factor: number;
}

/**
 * RRIF schedule invariants: ages strictly ascending, and factors non-decreasing with age
 * when comparing below the age-95 cap leg (where the factor jumps to and holds 20%).
 */
function assertRrifFactors(value: unknown, what: string): RrifFactor[] {
  return assertArray(value, what).map((entry, i) => {
    const f = assertObject(entry, `${what}[${i}]`);
    return {
      age: assertPositiveNumber(f.age, `${what}[${i}].age`),
      factor: assertNumber(f.factor, `${what}[${i}].factor`),
    };
  });
}

const RRIF_FIRST_AGE = 71;
const RRIF_CAP_AGE = 95;

/** Exactly one row per integer age 71..95 with a finite factor in (0, 1]. */
function assertRrifComplete(factors: RrifFactor[], what: string): RrifFactor[] {
  factors.forEach((f, i) => {
    if (!Number.isInteger(f.age)) {
      throw new Error(`Tax tables: ${what}[${i}] age ${f.age} must be an integer.`);
    }
    if (!(f.factor > 0 && f.factor <= 1)) {
      throw new Error(`Tax tables: ${what}[${i}] factor ${f.factor} must be in (0, 1].`);
    }
  });
  const seen = new Set<number>();
  for (const f of factors) {
    if (seen.has(f.age)) throw new Error(`Tax tables: ${what} has duplicate age ${f.age}.`);
    seen.add(f.age);
  }
  for (let age = RRIF_FIRST_AGE; age <= RRIF_CAP_AGE; age++) {
    if (!seen.has(age)) {
      throw new Error(
        `Tax tables: ${what} is missing a row for age ${age} (ages ${RRIF_FIRST_AGE}-${RRIF_CAP_AGE} are required).`,
      );
    }
  }
  const outOfRange = factors.find((f) => f.age < RRIF_FIRST_AGE || f.age > RRIF_CAP_AGE);
  if (outOfRange) {
    throw new Error(`Tax tables: ${what} age ${outOfRange.age} is outside ${RRIF_FIRST_AGE}-${RRIF_CAP_AGE}.`);
  }
  return factors;
}

function assertRrifMonotonic(factors: RrifFactor[], what: string): RrifFactor[] {
  for (let i = 1; i < factors.length; i++) {
    const prev = factors[i - 1]!;
    const cur = factors[i]!;
    if (cur.age <= prev.age) {
      throw new Error(
        `Tax tables: ${what}[${i}] age ${cur.age} must be strictly greater than ${what}[${i - 1}] age ${prev.age} (ascending schedule).`,
      );
    }
    if (prev.age < 95 && cur.age < 95 && cur.factor < prev.factor) {
      throw new Error(
        `Tax tables: ${what} factors must be non-decreasing with age below the 95 cap: factor at age ${cur.age} (${cur.factor}) is below factor at age ${prev.age} (${prev.factor}).`,
      );
    }
  }
  return factors;
}

/**
 * Parses and shape-validates a loaded JSON table. Throws a descriptive error on malformed
 * data — fail fast; a bad table must never silently produce garbage tax numbers.
 */
export function loadTables(json: unknown): TaxYearTables {
  const root = assertObject(json, "tax tables");

  const year = assertPositiveNumber(root.year, "year");
  if (root.province !== "ON") {
    throw new Error(`Tax tables: province must be "ON" (got ${String(root.province)}).`);
  }

  const federal = assertObject(root.federal, "federal");
  const ontario = assertObject(root.ontario, "ontario");

  const federalBrackets = assertLadderSorted(assertBrackets(federal.brackets, "federal.brackets"), "federal.brackets");
  if (federalBrackets[0]!.threshold !== 0) {
    throw new Error("Tax tables: federal.brackets must start at threshold 0.");
  }
  const ontarioBrackets = assertLadderSorted(assertBrackets(ontario.brackets, "ontario.brackets"), "ontario.brackets");
  if (ontarioBrackets[0]!.threshold !== 0) {
    throw new Error("Tax tables: ontario.brackets must start at threshold 0.");
  }

  const surtax = assertArray(ontario.surtax, "ontario.surtax").map((entry, i) => {
    const s = assertObject(entry, `ontario.surtax[${i}]`);
    return {
      rate: assertNumber(s.rate, `ontario.surtax[${i}].rate`),
      onTaxOverPctOfTaxable: assertNumber(s.onTaxOverPctOfTaxable, `ontario.surtax[${i}].onTaxOverPctOfTaxable`),
    };
  });

  // The blocks below were added in v5. Older custom tables that lack them load with neutral defaults
  // (no Ontario age/pension credit, tax reduction, LIFT or health premium, no 75+ uplift) so they keep working.
  // The bundled table must carry every block: tables.test.ts asserts that, so a default never hides a gap there.
  const ageCredit = assertObject(federal.ageCredit, "federal.ageCredit");
  const pensionIncomeCredit = assertObject(federal.pensionIncomeCredit, "federal.pensionIncomeCredit");
  const ontarioAgeCredit = assertObject(
    ontario.ageCredit ?? { amount: 0, reductionThreshold: 0, reductionRate: 0 },
    "ontario.ageCredit",
  );
  const ontarioPensionCredit = assertObject(
    ontario.pensionIncomeCredit ?? { amount: 0 },
    "ontario.pensionIncomeCredit",
  );
  const ontarioTaxReduction = assertObject(ontario.taxReduction ?? { basicAmount: 0 }, "ontario.taxReduction");
  const ontarioLift = assertObject(
    ontario.lift ?? { maxCredit: 0, employmentRate: 0, reductionRate: 0, individualThreshold: 0 },
    "ontario.lift",
  );
  const ontarioHealthPremium = assertObject(ontario.healthPremium ?? { bands: [] }, "ontario.healthPremium");
  const healthPremiumBands = Array.isArray(ontarioHealthPremium.bands)
    ? ontarioHealthPremium.bands.map((entry, i) => {
        const band = assertObject(entry, `ontario.healthPremium.bands[${i}]`);
        return {
          over: assertNumber(band.over, `ontario.healthPremium.bands[${i}].over`),
          base: assertNumber(band.base, `ontario.healthPremium.bands[${i}].base`),
          rate: assertNumber(band.rate, `ontario.healthPremium.bands[${i}].rate`),
          cap: assertNumber(band.cap, `ontario.healthPremium.bands[${i}].cap`),
        };
      })
    : (() => {
        throw new Error("Tax tables: ontario.healthPremium.bands must be an array.");
      })();

  const oas = assertObject(root.oas, "oas");
  const gis = assertObject(root.gis, "gis");
  const rrif = assertObject(root.rrif, "rrif");
  const tfsa = assertObject(root.tfsa, "tfsa");
  const rrsp = assertObject(root.rrsp, "rrsp");

  return {
    year,
    province: "ON",
    ...(root.payroll === undefined ? {} : { payroll: loadPayrollTables(root.payroll) }),
    federal: {
      brackets: federalBrackets,
      basicPersonalAmount: assertNumber(federal.basicPersonalAmount, "federal.basicPersonalAmount"),
      basicPersonalAmountMin: assertNumber(
        federal.basicPersonalAmountMin ?? federal.basicPersonalAmount,
        "federal.basicPersonalAmountMin",
      ),
      indexationFactor: assertPositiveNumber(federal.indexationFactor, "federal.indexationFactor"),
      ageCredit: {
        amount: assertNumber(ageCredit.amount, "federal.ageCredit.amount"),
        reductionThreshold: assertNumber(ageCredit.reductionThreshold, "federal.ageCredit.reductionThreshold"),
        reductionRate: assertNumber(ageCredit.reductionRate, "federal.ageCredit.reductionRate"),
      },
      employmentCreditAmount: assertNumber(federal.employmentCreditAmount, "federal.employmentCreditAmount"),
      pensionIncomeCredit: {
        amount: assertNumber(pensionIncomeCredit.amount, "federal.pensionIncomeCredit.amount"),
        incomeThreshold: assertNumber(
          pensionIncomeCredit.incomeThreshold,
          "federal.pensionIncomeCredit.incomeThreshold",
        ),
        reductionRate: assertNumber(pensionIncomeCredit.reductionRate, "federal.pensionIncomeCredit.reductionRate"),
      },
    },
    ontario: {
      brackets: ontarioBrackets,
      surtax,
      basicPersonalAmount: assertNumber(ontario.basicPersonalAmount, "ontario.basicPersonalAmount"),
      indexationFactor: assertPositiveNumber(ontario.indexationFactor, "ontario.indexationFactor"),
      ageCredit: {
        amount: assertNumber(ontarioAgeCredit.amount, "ontario.ageCredit.amount"),
        reductionThreshold: assertNumber(ontarioAgeCredit.reductionThreshold, "ontario.ageCredit.reductionThreshold"),
        reductionRate: assertNumber(ontarioAgeCredit.reductionRate, "ontario.ageCredit.reductionRate"),
      },
      pensionIncomeCredit: { amount: assertNumber(ontarioPensionCredit.amount, "ontario.pensionIncomeCredit.amount") },
      taxReduction: { basicAmount: assertNumber(ontarioTaxReduction.basicAmount, "ontario.taxReduction.basicAmount") },
      lift: {
        maxCredit: assertNumber(ontarioLift.maxCredit, "ontario.lift.maxCredit"),
        employmentRate: assertNumber(ontarioLift.employmentRate, "ontario.lift.employmentRate"),
        reductionRate: assertNumber(ontarioLift.reductionRate, "ontario.lift.reductionRate"),
        individualThreshold: assertNumber(ontarioLift.individualThreshold, "ontario.lift.individualThreshold"),
      },
      healthPremium: { bands: healthPremiumBands },
    },
    oas: {
      annualMax: assertNumber(oas.annualMax, "oas.annualMax"),
      annualMax75Plus: assertNumber(oas.annualMax75Plus ?? oas.annualMax, "oas.annualMax75Plus"),
      age75Uplift: assertNumber(oas.age75Uplift ?? 0.1, "oas.age75Uplift"),
      clawbackThreshold: assertNumber(oas.clawbackThreshold, "oas.clawbackThreshold"),
      recoveryRate: assertNumber(oas.recoveryRate, "oas.recoveryRate"),
    },
    gis: {
      annualMaxSingle: assertNumber(gis.annualMaxSingle, "gis.annualMaxSingle"),
      taperRate: assertNumber(gis.taperRate, "gis.taperRate"),
      exclusionEmployment: assertNumber(gis.exclusionEmployment, "gis.exclusionEmployment"),
      exclusionEmploymentBandEnd: assertNumber(
        gis.exclusionEmploymentBandEnd ?? gis.exclusionEmployment,
        "gis.exclusionEmploymentBandEnd",
      ),
      exclusionEmploymentBandRate: assertNumber(
        gis.exclusionEmploymentBandRate ?? 0,
        "gis.exclusionEmploymentBandRate",
      ),
      topUp: (() => {
        const topUp = assertObject(gis.topUp ?? { annualMax: 0, incomeExemption: 0, reductionRate: 0 }, "gis.topUp");
        return {
          annualMax: assertNumber(topUp.annualMax, "gis.topUp.annualMax"),
          incomeExemption: assertNumber(topUp.incomeExemption, "gis.topUp.incomeExemption"),
          reductionRate: assertNumber(topUp.reductionRate, "gis.topUp.reductionRate"),
        };
      })(),
    },
    rrif: {
      minimumFactors: assertRrifMonotonic(
        assertRrifComplete(assertRrifFactors(rrif.minimumFactors, "rrif.minimumFactors"), "rrif.minimumFactors"),
        "rrif.minimumFactors",
      ),
      preAge71Base: assertNumber(rrif.preAge71Base ?? 90, "rrif.preAge71Base"),
      minimumConversionAge: assertNumber(rrif.minimumConversionAge ?? 55, "rrif.minimumConversionAge"),
      maximumConversionAge: assertNumber(rrif.maximumConversionAge ?? 71, "rrif.maximumConversionAge"),
      defaultConversionAge: assertNumber(rrif.defaultConversionAge ?? 71, "rrif.defaultConversionAge"),
    },
    tfsa: {
      annualLimit: assertNumber(tfsa.annualLimit, "tfsa.annualLimit"),
      cumulativeRoomAsOf2026: assertNumber(tfsa.cumulativeRoomAsOf2026, "tfsa.cumulativeRoomAsOf2026"),
      roomStartAge: assertPositiveNumber(tfsa.roomStartAge, "tfsa.roomStartAge"),
    },
    rrsp: {
      incomeRate: assertNumber(rrsp.incomeRate, "rrsp.incomeRate"),
      annualLimit: assertNumber(rrsp.annualLimit, "rrsp.annualLimit"),
    },
  };
}

/**
 * Indexes the thresholds, then clamps them to be non-decreasing: t_i = max(t_i, t_{i-1}).
 * Ontario's $150,000 and $220,000 thresholds are fixed while the lower ones grow, so a lower
 * threshold can pass a fixed one (about 2044 for 107,785 at 1.9%). The law does not define that
 * case; the model lets the band whose start was passed collapse to zero width, so the fixed
 * threshold effectively rises with the indexed one and the ladder stays ascending.
 */
function indexBrackets(brackets: Bracket[], factor: number): Bracket[] {
  let previous = 0;
  return brackets.map((b) => {
    const threshold = Math.max(previous, b.indexed === false ? b.threshold : b.threshold * factor);
    previous = threshold;
    return {
      threshold,
      rate: b.rate,
      ...(b.indexed === undefined ? {} : { indexed: b.indexed }),
    };
  });
}

/**
 * Projects the tables forward `yearOffset` years: thresholds/limits are multiplied by each
 * jurisdiction's own indexationFactor^yearOffset (never a shared number), so federal and
 * Ontario tables drift apart independently over decades. The factors themselves do NOT
 * compound on each other and rates are untouched.
 *
 * What scales:
 *  - federal: bracket thresholds, BPA, age-credit amount + reduction threshold, employment
 *    amount, OAS recovery threshold.
 *  - ontario: bracket thresholds (except rows marked `indexed: false`), surtax thresholds, BPA,
 *    age and pension amounts, tax-reduction amount.
 *
 * What does not scale (fixed by annual announcement or legislation): TFSA/RRSP limits,
 * year-specific payroll ceilings and rates (read per calendar year from cpp-oas.json), GIS maximum,
 * OAS annual maximum, RRIF factors, all rates, LIFT and the health premium, and the factors themselves.
 *
 * Ontario's $150,000 and $220,000 brackets are legislatively unindexed (`indexed: false`); after
 * indexation the ladder is clamped to stay non-decreasing (see `indexBrackets`).
 */
export function applyIndexation(tables: TaxYearTables, yearOffset: number): TaxYearTables {
  const federalFactor = tables.federal.indexationFactor ** yearOffset;
  const ontarioFactor = tables.ontario.indexationFactor ** yearOffset;

  const fed = tables.federal;
  return {
    ...tables,
    federal: {
      ...fed,
      brackets: indexBrackets(fed.brackets, federalFactor),
      basicPersonalAmount: fed.basicPersonalAmount * federalFactor,
      basicPersonalAmountMin: fed.basicPersonalAmountMin * federalFactor,
      ageCredit: {
        amount: fed.ageCredit.amount * federalFactor,
        reductionThreshold: fed.ageCredit.reductionThreshold * federalFactor,
        reductionRate: fed.ageCredit.reductionRate,
      },
      employmentCreditAmount: fed.employmentCreditAmount * federalFactor,
      // The $2,000 federal pension income amount is fixed by statute, not indexed.
      pensionIncomeCredit: fed.pensionIncomeCredit,
    },
    ontario: {
      ...tables.ontario,
      brackets: indexBrackets(tables.ontario.brackets, ontarioFactor),
      surtax: tables.ontario.surtax.map((s) => ({
        rate: s.rate,
        onTaxOverPctOfTaxable: s.onTaxOverPctOfTaxable * ontarioFactor,
      })),
      basicPersonalAmount: tables.ontario.basicPersonalAmount * ontarioFactor,
      ageCredit: {
        amount: tables.ontario.ageCredit.amount * ontarioFactor,
        reductionThreshold: tables.ontario.ageCredit.reductionThreshold * ontarioFactor,
        reductionRate: tables.ontario.ageCredit.reductionRate,
      },
      pensionIncomeCredit: { amount: tables.ontario.pensionIncomeCredit.amount * ontarioFactor },
      taxReduction: { basicAmount: tables.ontario.taxReduction.basicAmount * ontarioFactor },
      lift: tables.ontario.lift,
      healthPremium: tables.ontario.healthPremium,
    },
    oas: {
      ...tables.oas,
      clawbackThreshold: tables.oas.clawbackThreshold * federalFactor,
    },
  };
}
