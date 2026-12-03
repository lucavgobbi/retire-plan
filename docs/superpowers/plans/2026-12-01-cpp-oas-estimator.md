# CPP & OAS estimator tutorial — implementation plan

Date: 2026-12-01 · Status: approved scope

**Decisions (2026-12-01):** tutorial inputs are saved with the plan; single person only
(no couples); QPP / Quebec is not supported.

## Goal

A guided, step-by-step tutorial in which a user enters what they know about their
CPP contributions and their plans to stop working, picks when to start CPP and OAS,
and gets an estimate of the monthly and annual amounts. On finish, the estimate fills
the plan's `cpp` / `oas` income streams.

## Where the code is today

- CPP and OAS are plain `IncomePlan` streams (`kind: "cpp" | "oas"`) with a
  user-entered `annualAmount` at `startAge` plus `raiseRate`
  (`packages/engine/src/types.ts`).
- `apps/web/src/views/plan/BenefitAmountGuide.tsx` and `benefitAmounts.ts` only apply
  claim-age factors to an amount the user already has. Neither one computes an
  entitlement from earnings.
- `packages/engine/data/tax/ca-2026.json` holds the 2026 YBE, YMPE, YAMPE and rates
  used for payroll deductions. There is no historical YMPE series.
- The engine already models OAS recovery tax (`tax/oasClawback.ts`) and GIS.
- `SetupWizard.tsx` provides a modal, multi-step dialog pattern (focus trap, step
  navigation, draft validation) that the tutorial should reuse.
- `docs/assumptions.md` currently states: "The CPP pension remains the amount entered
  by the user. Future CPP pension accrual … [is] outside the payroll model."

## Rules to model (researched, 2026 figures)

### CPP retirement pension

| Item                                   | Value / rule                                                                                                                                                                                                                                                |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| YBE                                    | $3,500 (frozen)                                                                                                                                                                                                                                             |
| YMPE 2026 / 2027                       | $74,600 / $76,700                                                                                                                                                                                                                                           |
| YAMPE 2026 / 2027                      | $85,000 / $87,400 (about 1.14 × YMPE)                                                                                                                                                                                                                       |
| Max retirement pension at 65, Jan 2026 | $1,507.65/month                                                                                                                                                                                                                                             |
| Contributory period                    | From age 18 (or Jan 1966) to the month the pension starts (latest 70)                                                                                                                                                                                       |
| Base component                         | 25% × average of pensionable earnings, each year's earnings capped at the YMPE and indexed by MPEA / YMPE(year). MPEA is the average YMPE of the start year and the 4 prior years.                                                                          |
| Child-rearing drop-out (base)          | Months caring for a child under 7 with low or no earnings. Applied first, only if it helps.                                                                                                                                                                 |
| General drop-out (base)                | Lowest 17% of the remaining months, about 8 years. The period can't fall below 120 months.                                                                                                                                                                  |
| Months after 65 (base)                 | Low months after 65 can be replaced by working months after 65. Zero months after 65 are excluded when the pension is deferred.                                                                                                                             |
| First additional (enhancement)         | Years 2019 and later. Earnings up to the YMPE × phase-in factor (2019 0.15, 2020 0.30, 2021 0.50, 2022 0.75, 2023+ 1.0). Replacement is 8.33%, averaged over the best 40 years (÷ 480 months). No general drop-out. Child-rearing uses a _drop-in_ instead. |
| Second additional (CPP2)               | Years 2024 and later. Earnings between the YMPE and the YAMPE. Replacement is 33.33%, averaged over the best 40 years.                                                                                                                                      |
| Start-age adjustment                   | −0.6%/month before 65 (−36% at 60); +0.7%/month after 65 (+42% at 70)                                                                                                                                                                                       |
| After start                            | Indexed to CPI every January. A Post-Retirement Benefit is earned if the person keeps contributing.                                                                                                                                                         |

The enhancement formulas (first and second additional) come from CPP Act ss. 53.3–53.6.
Before coding, check them against the Act text, especially whether the first
additional earnings exclude the YBE. Then validate against the 2026 maximum of
$1,507.65 (see Testing).

### OAS pension

| Item              | Value / rule                                                                                                                                                                                               |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Max, Oct–Dec 2026 | $762.50/month (65–74), $838.75/month (75+, the +10% at 75)                                                                                                                                                 |
| Residence         | Years in Canada after age 18 ÷ 40 (partial pension). At least 10 years needed if living in Canada, 20 if abroad.                                                                                           |
| Deferral          | +0.6%/month after 65, up to +36% at 70. No GIS while deferring.                                                                                                                                            |
| Recovery tax      | 15% of net world income above the threshold. Payments from Jul 2026 to Jun 2027 use 2025 income and a $93,454 threshold. The 2026-income threshold is $95,323 (full recovery at about $155,320 for 65–74). |
| Indexing          | CPI, quarterly                                                                                                                                                                                             |

## Design

### 1. Data file: `packages/engine/data/benefits/cpp-oas.json`

- `ympe`: year → amount for 1966–2027 (from CRA "CPP contribution rates, maximums and
  exemptions"). The historical series is needed for MPEA indexing of past earnings.
- `yampe`: 2024–2027.
- `firstAdditionalPhaseIn`: {2019: 0.15, 2020: 0.30, 2021: 0.50, 2022: 0.75}, with 1.0
  for 2023 and later.
- `cppMaxAt65Monthly` (for validation and the UI), `oasMaxMonthly` {65–74, 75+} with
  quarter label, `oasRecoveryThreshold`, `checkedOn` date.
- Record the sources in `packages/engine/data/benefits/SOURCES.md`, following the
  existing `data/tax/SOURCES.md` convention.
- Future YMPE is projected with a wage-growth assumption (default CPI + 1%, editable in
  the tutorial). When CRA publishes the next year's YMPE, the official figure goes in
  the file.

### 2. Engine: pure estimators (no simulation changes)

`packages/engine/src/benefits/cppEstimate.ts`

```ts
export interface CppEarningsYear {
  year: number;
  pensionableEarnings: number;
}
export interface CppEstimateInput {
  birthYear: number;
  history: CppEarningsYear[]; // past years (from Statement of Contributions)
  futureEarnings: { untilAge: number; ratioOfYmpe: number } | { untilAge: number; annual: number };
  childRearing?: { childBirthYear: number }[]; // primary caregiver periods, < age 7
  startAge: number; // 60..70, whole years for v1
  wageGrowth: number; // for projecting YMPE beyond published years
}
export interface CppEstimate {
  monthlyAtStart: number;
  annualAtStart: number; // nominal, start-year dollars
  monthlyTodayDollars: number;
  components: { base: number; firstAdditional: number; secondAdditional: number };
  ageFactor: number;
  monthsCounted: number;
  monthsDroppedGeneral: number;
  monthsDroppedChildRearing: number;
  notes: string[]; // e.g. "fewer than 120 months, drop-out limited"
}
export function estimateCpp(input: CppEstimateInput, data: CppOasData): CppEstimate;
export function estimateCppAllAges(input, data): CppEstimate[]; // 60..70, for comparison
```

`packages/engine/src/benefits/oasEstimate.ts`

```ts
estimateOas({ birthYear, residenceYearsAt65, livingInCanada, startAge, cpi }, data)
  → { eligible, residenceFraction, monthlyAtStart, annualAtStart, monthlyAt75, notes }
```

Implementation notes:

- Work in months internally: contributory months, then the drop-outs. Output yearly.
- The calculation runs as a sequence of small functions: `contributoryPeriod`,
  `adjustEarnings` (MPEA indexing), `applyChildRearingDropout`, `applyGeneralDropout`,
  `baseComponent`, `firstAdditional`, `secondAdditional`, `ageFactor`. Each one is unit
  tested.
- Move `cppClaimAgeFactor` from the web helper into the engine and reuse it from
  `benefitAmounts.ts`, so the factor lives in one place.
- Export from `packages/engine/src/index.ts`.

### 3. Web: the tutorial (`apps/web/src/components/benefitsTutorial/`)

A modal stepper built on the `SetupWizard` dialog pattern (the `trapTab` focus trap,
the step title focused on change, `data-invalid-draft` gating). Steps:

1. **Intro.** What CPP and OAS are and what you'll need. Link to My Service Canada
   Account → _Statement of Contributions_.
2. **Contribution history.** Three ways to enter it:
   - _Paste:_ a textarea that parses "year earnings" rows copied from the Statement of
     Contributions. It is tolerant of `$`, commas and tabs, and shows a parsed preview
     table that can be edited.
   - _Quick estimate:_ "I started working at age __; most years I earned about __% of
     the maximum (or 'at or above the max')".
   - _Year-by-year table:_ manual entry.
3. **Future work.** "I plan to stop contributing at age __". The default comes from
   the plan's employment incomes (`endAge` / `endAtRetirement`). Earnings until then
   are prefilled from the plan's salary as a ratio of YMPE and can be edited.
4. **Optional adjustments.** Child-rearing years (child birth years, primary-caregiver
   checkbox). Disability is out of scope for v1, with a note that says so.
5. **CPP start age.** A slider from 60 to 70 and a table and small chart of the monthly
   amount at each age. It also shows the cumulative break-even age compared with 65,
   and the component breakdown (base, first additional, second additional).
6. **OAS.** Years lived in Canada after 18 (or "since age __ and staying"), currently in
   Canada (y/n), start age 65–70. It shows the 65–74 and 75+ amounts, the eligibility
   message, and a recovery-tax warning computed with the existing `oasClawback` if the
   expected retirement income is above the threshold. It also repeats the GIS-deferral
   caveat from `BenefitAmountGuide`.
7. **Review & apply.** A summary with the "estimate, not an entitlement decision"
   disclaimer. **Apply** creates or updates the plan's `cpp` and `oas` income streams
   (`startAge`, `annualAmount` in nominal start-year dollars, `raiseRate` = scenario
   inflation) by dispatching existing plan actions.

Entry points: a "Estimate CPP & OAS step by step" button in the Incomes section, a link
inside `BenefitAmountGuide`, and an optional prompt in the setup wizard's Income step
when the user adds CPP or OAS.

### 4. Persistence (required)

The tutorial inputs are saved, so users don't have to paste their history again and can
reopen the tutorial with everything prefilled. Add an
optional `plan.benefitEstimates?: { cpp?: CppEstimateInput; oas?: OasEstimateInput }`
and include it in schema validation (`storage/schema.ts`), a migration
(`storage/migrations.ts`) and export/import. The streams it fills stay ordinary
`IncomePlan`s, so the simulation is unaffected. Record the link from estimate to stream
(`incomeId`) so a re-run updates the stream instead of duplicating it.

### 5. Amount units

`annualAmount` is the amount at `startAge`, and `raiseRate` applies from there. The
estimator should therefore return **nominal start-year dollars**: the today's-dollar
estimate × (1 + inflation)^(start year − current year). The UI shows both values.
Before building, confirm this against how `simulate.ts` treats `annualAmount`.

## Testing

- **Golden checks against official figures:**
  - Someone born in 1961 who earned at or above the YMPE every year from 18 and starts
    at 65 in Jan 2026 should produce about $1,507.65/month. Allow a small tolerance for
    month-level rounding.
  - Zero earnings → $0.
  - Max OAS with 40 years of residence → $762.50.
  - 20 years of residence → 50%.
  - 9 years of residence while living in Canada → not eligible.
- **Unit tests:** the age factors at 60, 65 and 70; the 120-month floor on drop-outs;
  that the child-rearing drop-out applies only when it helps; MPEA indexing; the
  first-additional phase-in factors; the YMPE–YAMPE band.
- **Cross-check:** run 3–4 profiles through the official Canadian Retirement Income
  Calculator and record the results in `docs/validation/cpp-oas-estimator.md`
  (following `cross-check.md`).
- **Web:** tests for the paste parser (messy input, `$`, commas, blank lines, years out
  of range), the stepper navigation and focus, and Apply creating or updating streams
  (following `SetupWizard.test.tsx`).

## Phases

1. Engine data file plus `estimateCpp` (base and enhancement) and `estimateOas`, with
   the golden and unit tests.
2. Persistence: the `plan.benefitEstimates` schema, migration, export/import, and a
   round-trip test. This lands before the UI so the tutorial never ships without saving.
3. The tutorial UI: history (paste and quick), future work, start age, OAS, and apply.
   It saves its inputs, prefills from them when reopened, and re-running updates the
   linked streams.
4. Child-rearing drop-out and drop-in, the break-even chart, the setup-wizard entry
   point, and docs (`assumptions.md`, `web-ui.md`, README test counts).

## Out of scope (v1) / follow-ups

- QPP / Quebec: not supported, by decision. The tutorial assumes all contributions are to CPP.
- Disability drop-out, pension sharing and credit splitting, survivor benefits.
- The Post-Retirement Benefit from working while receiving CPP.
- Engine: the automatic +10% OAS at 75 (currently not modeled; noted in
  `BenefitAmountGuide`), and suppressing GIS while OAS is deferred.
- Couples: not supported, by decision. The estimator models one contributor, matching the
  single-person plan.

## Sources

- [Maximum benefit amounts, CPP 2026 & OAS Oct–Dec 2026 (canada.ca)](https://www.canada.ca/en/employment-social-development/programs/pensions/pension/statistics/2026-quarterly-october-december.html)
- [CPP enhancement (canada.ca)](https://www.canada.ca/cpp-enhancement)
- [Child-rearing provisions (canada.ca)](https://www.canada.ca/en/services/benefits/publicpensions/cpp/child-rearing.html)
- [OAS benefit amount (canada.ca)](https://www.canada.ca/en/services/benefits/publicpensions/old-age-security/benefit-amount.html)
- [OAS payments (canada.ca)](https://www.canada.ca/en/services/benefits/publicpensions/old-age-security/payments.html)
- [CPP Act ss. 53.3–53.6 (justice.gc.ca)](https://laws-lois.justice.gc.ca/eng/acts/c-8/)
- [2027 YMPE/YAMPE (Advisor.ca)](https://www.advisor.ca/tax/tax-news/cpp-maximum-pensionable-earnings-for-2027-posted/)
- [Child-rearing drop-out (TaxTips)](https://taxtips.ca/seniors/child-rearing-drop-out.htm)
