# Documented v1 Assumptions

Every simplification below is deliberate and pinned by tests; this file grows as
upcoming tasks (golden projection, cross-check) land their documented simplifications.

## Mortgage rate convention

`DebtPlan.rate` / `mortgageYear`'s `annualRate` is a nominal annual rate compounded
semi-annually. The engine converts it to the selected payment frequency with
`(1 + rate/2)^(2/k) − 1`, where `k` is 12, 26, or 52. This uses the Canadian quoted-rate
convention selected for the model; Interest Act s.6 requires the mortgage to disclose
whether the rate is calculated yearly or half-yearly.

### Negative amortization

`mortgageYear` reports fields only — it never emits warnings. If a payment cannot cover
a month's interest the balance rises; the **stepper** detects `endBalance > startBalance`
(with a positive payment) and emits a warning event itself (Review Focus #5).

## Tax-table indexation

OAS recovery tax is capped at the OAS amount actually paid in that year. If the OAS
income stream has not started, no recovery tax is charged even when net income is above
the recovery threshold.

Ontario's $150,000 and $220,000 bracket thresholds stay fixed while the first two
brackets index. Because the indexed thresholds eventually overtake the fixed ones
(Ontario's second threshold passes $150,000 around 2044, and the third passes $220,000
around 2066), every bracket table is made non-decreasing after indexation: each
threshold is the larger of itself and the one before it. A band whose start has passed the
next fixed threshold collapses to zero width, and the fixed threshold effectively rises
with the indexed one. This is a modelling choice; the law does not say what happens when
indexed thresholds overtake the fixed $150,000 and $220,000 amounts. Without it the tax
ladder would run backwards and the engine would overstate Ontario tax. The federal basic
personal amount phases down linearly from its indexed maximum to minimum between the 29%
and 33% bracket starts.

Later years use a flat 2.0% federal and 1.9% Ontario indexation. The federal factor
for 2027 has already been published as 2.6% (BPA $16,879, 29% bracket start $186,157,
OAS recovery threshold $97,801), so the model is a few tens of dollars low in 2027 and
the gap carries into every later year, because later years compound from the 2.0%
2027 value. [CRA indexation table](https://www.canada.ca/en/revenue-agency/services/tax/individuals/frequently-asked-questions-individuals/adjustment-personal-income-tax-benefit-amounts.html)

## Ontario tax credits and premium

Ontario tax includes the indexed age and pension income amounts, the $300 indexed tax
reduction, the Low-income Individuals and Families Tax (LIFT) credit, and the Ontario
Health Premium. LIFT uses individual income only; the family-income threshold is not
modeled. Its income test uses the engine's taxable-income proxy. The LIFT amount and
Health Premium bands remain at their 2026 values in projected years.

Refundable and income-tested credits are not modeled: the Canada Groceries and Essentials
Benefit (the former GST/HST credit), the Ontario Trillium Benefit, the Canada Workers
Benefit, Ontario GAINS and the Ontario Seniors Care at Home credit. The federal
alternative minimum tax is not modeled, and neither are the medical, donation, disability
and caregiver credits. For a low-income retiree the omitted refundable
benefits can be worth roughly $1,500 to $2,500 a year.

## OAS and GIS maximums

OAS and GIS use the October to December 2026 amounts, the latest published quarter, and
hold them flat in every projected year. The January 2027 increase (+0.4%) is announced
without dollar amounts. The entered OAS amount is taken to be the 65 to 74 rate; from age 75
the engine adds the permanent 10% increase on top of it (OAS Act s. 7.1). If you enter the
75+ amount for a start age of 75 or later, the engine adds the 10% a second time.

GIS counts the first $5,000 of employment income as exempt and 50% of the part between
$5,000 and $15,000. It also tapers the top-up: the base supplement falls 50 cents per
dollar of income, the top-up falls 25 cents per dollar above $2,000. The top-up amount
($177.00 a month) is derived from the published cut-offs because the indexed statutory
amount is not on any official page read, so the GIS cut-off is about 0.1% under the
published figure. Spouse status and quarterly timing remain simplifications.

The OAS and GIS maximums stay flat in nominal dollars in every projected year, while the
OAS recovery threshold is indexed with the federal factor and the income streams you enter
grow at their own raise rates. The actual maximums, and the GIS income cut-offs, are
re-indexed to the CPI every quarter, so a long projection overstates the loss of GIS
relative to real life: at 2% a year the GIS maximum would be about $16,700 after 10 years,
against $13,667 here. GIS employment income is counted net of the full CPP and EI
withholding; the law deducts only the enhanced CPP and CPP2 (base CPP and EI are credits,
not deductions), so GIS is overstated by up to about half of the base CPP and EI for a
working 65-to-69-year-old earning above $15,000. RRSP deductions are also not subtracted
from the GIS income. [ESDC OAS payments and CPI updates](https://www.canada.ca/en/services/benefits/publicpensions/cpp/old-age-security/payments.html)

## Projection-year tax indexation

The loaded tax table is labelled with its base calendar year. For age `a`, the stepper
derives the projected calendar year as `birthYear + a` and applies the federal and
Ontario indexation factors from that year to the table year. This scales tax brackets,
indexed personal credits, Ontario surtax thresholds, and the OAS recovery threshold. The
federal pension income amount stays at its statutory $2,000 cap. Ontario's age and pension
amounts and tax-reduction basic amount index; the $150,000/$220,000 brackets do not.
Federal BPA max/min values and their bracket-start phase-down thresholds index. LIFT and
Health Premium bands remain unindexed. Parameters fixed by
annual announcement (including RRIF factors, TFSA/RRSP dollar limits, and OAS/GIS
maximums) remain at their base-table amounts in v1; future announced values are not
forecast.

## Payroll-year parameters

CPP base and first-additional rates, EI rate, YMPE, YAMPE and EI maximum use the published
values for the projected calendar year (2026 and 2027: CPP base 4.95% then 4.75%, first
additional 1.00%, EI 1.63% then 1.64%). Later years hold the 2027 values flat because no
forward values are official. The base CPP credit and enhanced CPP deduction follow the
year's rates. CPP2 remains 4%; the basic exemption and EI refund threshold stay at their
base-table values. These ceilings and rates live only in `cpp-oas.json`, not in the tax
table. The ceilings stay flat from 2028 on, while the CPP and OAS estimators in the Plan
tutorial grow the YMPE and YAMPE at an editable wage-growth rate, so estimated pensions
and payroll deductions follow different earnings paths. For a worker still earning above
about $77,000 in the 2040s, CPP and EI withholding is understated by up to roughly $1,500
to $3,500 a year. The CRA 2027 CPP table prints only the combined 5.75% rate; the 4.75%
base and 1.00% first-additional split used here is an inference (about $150 a year in
credit and deduction allocation). [CRA CPP rates and maximums](https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/payroll/payroll-deductions-contributions/canada-pension-plan-cpp/cpp-contribution-rates-maximums-exemptions.html) · [CRA EI rates and maximums](https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/payroll/payroll-deductions-contributions/employment-insurance-ei/ei-premium-rates-maximums.html)

## Retirement-linked salary

Employment streams set to **Until retirement** pay through the year before the
retirement age resolved for the run. The base age applies unless a scenario
overrides it. If the start age is at or after that retirement age, the linked
stream pays nothing. Salary and bonus use the same active years. Fixed end ages
are inclusive, and older streams without an end age or a retirement link stay
ongoing. CPP, OAS, expenses and savings steps use their own ages.

### Employment RRSP contributions

Each employment income can target one named RRSP. Choose annual dollars or a
percentage of raised base salary for personal deposits. The company can use
either method or match a percentage of the personal deposit that lands.
A 100% match adds one company dollar per personal dollar. Salary percentages
exclude bonuses. Deposits follow the employment schedule, including retirement cutoff when enabled.

Fixed and salary-based company amounts use shared RRSP room first, in income
stream order. Personal and matching amounts then use the remaining room in
the same order. The personal amount is limited by pay from that job and
by net wages, which are the wages less payroll deductions and less only the extra
income tax the wages cause (the tax with the wages and the personal and employer
deductions, minus the tax without them; other income, a sale gain and cash interest
count in both, and RRSP withdrawals count in neither). The search is by whole cents
and assumes that a larger deposit never becomes affordable once a smaller one is not.
The engine reserves this amount
before expenses, mortgage payments and general savings. It fixes the amounts
before pricing withdrawals and books them after withdrawals, so new deposits
are unavailable to fund this year's shortfall. Missing or ambiguous destinations and previous capped formulas awaiting
review produce warnings and book no deposit.

A legacy surplus-match step remains available for saved plans and requires
employment pay. When an employment setup books a company deposit, the surplus step makes
personal deposits only and the projection warns about the overlap.
Review the legacy step and configure the intended company match on the
corresponding employment income.

## Employee payroll deductions

The optional scenario payroll settings enable CPP and EI independently. Legacy
scenarios omit payroll deductions, and enabled scenarios use the employee share
for one Ontario taxpayer with one employer per calendar year. All active employment
streams, bonuses and landed employer RRSP deposits share a single calculation
of CPP, CPP2 and EI. The model assumes a group RRSP that permits withdrawals
during employment, so employer deposits are pensionable and insurable under
the same rules as wages. Payroll models employee deductions only.
Self-employment, Quebec payroll and multi-employer reconciliation are outside
the model. [CRA taxable benefits and payroll guide](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/t4130/employers-guide-taxable-benefits-allowances.html)

The CPP base and first-additional rates, the EI rate, the YMPE, YAMPE and EI maximum
insurable earnings use the published values for the projected calendar year: 2026 and
2027 are in the data (CPP base 4.95% then 4.75%, first additional 1.00%, EI 1.63% then
1.64%). Later years hold the 2027 ceilings and rates flat, because there is no official
forward value, and the base CPP credit and the enhanced CPP deduction follow the year's
rates. The CPP2 rate (4%), the basic exemption and the EI refund threshold stay at the
base-table values. The projection does not fetch current payroll rates or forecast
changes announced for later years.

CPP, including CPP2, applies in modeled years at ages 18 through 69. The
optional age 65–69 election applies only when a positive configured CPP
retirement pension is paid in the same scenario and year. This annual model
uses whole years for birthdays and elections. Actual payroll starts after
the month of the 18th birthday, continues through the month of the 70th
birthday, and generally changes in the month after an employer receives a
valid CPT30 election. CPP-recognized disability, election revocations and
partial-year payroll require more detail than the plan stores. EI remains
age independent.

Gross payroll withholding appears separately from income tax. The annual cash
cost is total withholding minus the EI refund, reconciled in the same model
year when annual insurable earnings are $2,000 or less. Base CPP and EI retained
after the refund generate non-refundable federal and Ontario credits. First
additional CPP and CPP2 reduce taxable income and the OAS recovery income proxy.
GIS uses employment income net of payroll before its existing exemption. The
RRSP room calculation continues to use gross employment income. Annual tax
and payroll deductions reduce available cash before savings or deficit funding.

The simulation still pays the CPP and OAS amounts held in the plan's income
streams; it does not accrue CPP from simulated earnings. The CPP Post-Retirement
Benefit and EI benefit payments are outside the payroll model. The Plan tutorial
can estimate the entered amounts from contribution history, and its Apply step
writes them into those streams.

The CPP estimate models the base pension (25% of average pensionable earnings),
the first additional pension (8.33%) and the second additional pension (33.33%
of earnings between the YMPE and YAMPE). Earnings are indexed to the Maximum
Pensionable Earnings Average (MPEA) for the year the pension starts. Base
drop-outs apply in statutory order: child-rearing months, months after 65, then
the 17% general drop-out, limited to 120 remaining months. The base
child-rearing exclusion (months with a child under 7, primary caregiver) is used
only when it raises the base pension. The enhancement credit is separate: for
each year of a child under 7, the child-rearing amount replaces that year's
enhancement earnings only when it is larger. The credit uses the five years
before the child's birth year and a 36-month minimum divisor, and its larger
earnings may fall outside the highest 480 months. Each child's lookback uses
actual earnings, not the amounts credited for earlier children (the Act chains
them), so closely spaced children can be slightly understated. Start-age factors are −0.6% per month
before 65 and +0.7% per month after, for ages 60 to 70. Future YMPE and YAMPE
grow at an editable wage-growth rate that defaults to inflation plus 1%.
Published values run through 2027.

The OAS estimate applies the residence fraction (whole years of residence after
18, out of 40; at least 10 years of residence after 18 if living in Canada, 20 if living
abroad, to qualify) to the bundled
full pension, and the 0.6% per month deferral increase to age 70. Partial
pensions use the greatest of the statutory alternatives. The 75+ amount is
shown, and the simulation applies the 10% increase at 75 to the OAS amount you
enter (taken as the 65 to 74 rate; see "OAS and GIS maximums"). Amounts are
gross; GIS and recovery tax are modelled separately.

Estimates use 2% inflation, because the app has no scenario-wide inflation
setting, to convert between today's dollars and the nominal start-year amount
stored in the stream. The calculation works in whole years, with birth, stop
work, child-rearing periods and pension start all on January 1. Estimates are
not entitlement decisions. Out of scope: QPP and Quebec, couples, CPP
disability, the Post-Retirement Benefit, pension sharing and survivor
benefits. [CPP Act, sections 46 to 53.6](https://laws-lois.justice.gc.ca/eng/acts/C-8/) · [OAS Act, sections 3 and 7.1](https://laws-lois.justice.gc.ca/eng/acts/O-9/FullText.html) · [CRA Ontario 2026 payroll tables](https://www.canada.ca/en/revenue-agency/services/forms-publications/payroll/t4032-payroll-deductions-tables/t4032on-jan/t4032on-january-general-information.html) · [CRA CPP elections and cutoffs](https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/payroll/payroll-deductions-contributions/canada-pension-plan-cpp/starting-stopping-cpp-deductions.html) · [CRA EI credit and refund](https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/about-your-tax-return/tax-return/completing-a-tax-return/deductions-credits-expenses/line-31200-employment-insurance-premiums-through-employment.html) · [Service Canada PRB eligibility](https://www.canada.ca/en/services/benefits/publicpensions/cpp/cpp-post-retirement/eligibility.html)

## Monte Carlo returns

Monte Carlo draws independent annual normal returns for equity, bonds, and cash,
centered on the scenario's return assumptions. Standard deviations are absolute
percentage-point deviations (for example, 18% means 0.18), not multipliers. A draw
is floored at -100%; no generated return can lose more than the full asset value.
The configured 32-bit seed reproduces the same paths. Success probability is the
fraction of simulated paths marked successful by the year stepper. Final-wealth
percentiles summarize separate paths; charts and yearly details use one actual run
at the median final-wealth order statistic and never combine percentile values into
a synthetic cash-flow path.

## JST historical return proxy

Historical mode uses the bundled JST Macrohistory Database R.6 USA annual equity,
government bond, and bill return rates. The observation series spans 1872–2020 and
is measured in nominal USD. It is a non-Canadian proxy: fractional return rates are
applied to plan balances without CAD/USD conversion or modeled currency-return
effects. Existing Canadian/Ontario taxes and modeled benefits remain in effect;
historical tax, benefit, and household cashflows are not replayed.

`historicalConfig.startYear` selects the earliest rolling-window start. Each complete
window maps its first source year to the plan's current age and advances one source
year per age; the horizon includes both current and end ages. The engine runs every
complete window from that start through the last one fitting within 2020. Windows
never wrap or reach the present. Success rate and final-wealth percentiles summarize
separate windows; the displayed path is one actual window nearest median final wealth.

The bundled partial dataset is licensed CC BY-NC-SA 4.0 for noncommercial use;
redistribution and derivatives require attribution and the same license. Source page,
release, extraction method, data fields, license details, consultation date, and
required JST citations are in `packages/engine/data/historical/SOURCES.md`. Cite both
the 2017 Macrofinancial History paper and the 2019 Rate of Return paper when using
these return series.

## RRIF prescribed factors

The engine uses the CRA chart's **All other RRIFs** column, ages 71–94, with the 20%
factor from age 95 onward, and `1 / (90 − age)` for an account converted before 71.
Qualifying and legacy RRIF columns are not modeled. The factor is chosen by the age at
January 1 of the year, and the minimum is the opening balance times that factor. The plan
stores only the birth year, so the age at January 1 is taken as the projection age minus
1, which assumes the birthday falls after January 1. The
first minimum falls in the year after the RRSP converts, and the conversion age is the
account's `rrifConversionAge` (default 71, allowed 55 to 71). The 55 lower bound is the
plan's choice, not a CRA rule. The full schedule is pinned in
`packages/engine/tests/benefits/rrif.test.ts` and sourced in
`packages/engine/data/benefits/SOURCES.md`.

## Year stepper conventions

- **RRSP room availability (in-year):** the optional opening limit is the amount
  from the CRA notice of assessment for the first projection year; absent means
  zero. Deposits use that room and only go to accounts not yet converted to RRIF.
  At year end the model carries forward unused room and adds 18% of this year's
  earned income (gross employment plus taxable employer RRSP benefits), up to the
  annual limit, while age is 71 or younger. CRA uses prior-year earned income;
  this annual stepper makes the new amount available in the next projected year.
  Group RRSP deposits do not generate pension adjustments. When no opening limit is
  entered, RRSP room is zero in the first year, so an RRSP savings step or employment
  deposit lands nothing that year. The projection warns once, suggesting you enter
  the limit from your notice of assessment, but only when the empty room is what stopped
  a deposit: with no surplus to save there is no warning. [CRA RRSP guide](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/t4040/rrsps-other-registered-plans-retirement.html) · [CRA Pension Adjustment Guide](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/t4084/pension-adjustment-guide.html)
- **Savings-policy RRSP deductions:** every landed policy RRSP employee deposit is
  deducted in the same modeled year. Since the tax reduction affects available
  surplus, the simulator iterates the policy allocation and deduction from zero
  to the least fixed point, up to 50 passes. The separate full-RRSP refund stream
  uses the same-year deduction after all actual RRSP deposits.
- **TFSA room:** room is seeded at the full cumulative limit since 2009 ($109,000 in 2026) for anyone aged 18 or over, whatever the real eligibility year, past
  contributions or withdrawals, or the existing TFSA balance. A person who turned 18 in
  2014 has $83,500, not $109,000, and a person with a $90,000 TFSA balance has about
  $19,000 of room left. Plans with a TFSA step can therefore shelter more than the law
  allows. The annual limit also stays at $7,000, although the 2027 limit is published at
  $7,500 and the limit is indexed in $500 steps. [CRA limits table](https://www.canada.ca/en/revenue-agency/services/tax/registered-plans-administrators/pspa/mp-rrsp-dpsp-tfsa-limits-ympe.html)
- **Pension income credits:** the federal and Ontario pension income amounts apply
  only to eligible RRIF withdrawals at age 65 or older. The simulator tracks the
  minimum and the converted-account share of any additional RRSP draw. Unconverted
  RRSP lump sums, CPP and OAS do not qualify; the current income schema does not
  identify any other plan stream as eligible pension income (a defined-benefit pension
  entered as other income loses up to about $370 a year of credits). The reported
  marginal rate adds $100 of RRSP withdrawal and treats that extra dollar like any
  further RRIF dollar: at 65 or older it raises the eligible amount by the converted
  share, so while the eligible income is below the $2,000 federal ($1,796 Ontario) cap
  the extra credit lowers the marginal rate. When the RRSP balance left after the
  minimums is under $1.00, the converted share is 0 (a dust balance counts as no balance),
  so cents of RRIF balance cannot swing the marginal rate. [CRA line 31400](https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/about-your-tax-return/tax-return/completing-a-tax-return/deductions-credits-expenses/line-31400-pension-income-amount.html)
- **RRIF minimum's own tax:** the year's obligation prices the mandatory RRIF minimum's
  marginal tax in, so a year funded only by the minimum lands in the funding branch it
  really belongs to (its tax is never silently swallowed by a surplus clamp).
- **Deficit gross-up:** RRSP and non-registered draws share one solver. It finds the
  smallest whole-cent gross draw whose proceeds, after that draw's own incremental tax,
  cover the remaining need. If the whole balance cannot cover it, the balance is drawn
  and the residual is taken from the next account in the withdrawal order or recorded as
  shortfall. A fully funded year therefore never reports a cent-level shortfall; the
  last cent can overshoot the need by less than a cent of proceeds, which is not
  tracked.
- **Mortgage funding:** scheduled installments are capped at opening balance plus
  scheduled interest in the payoff year. After payroll costs and any configured
  employment deposits, available income, cash and withdrawals cover income tax,
  then mortgage installments, then living expenses. Unpaid installments count
  toward the annual shortfall and are added back to the mortgage balance at year
  end. Interest for the current year follows the scheduled amortization. The next
  year's interest starts from the higher balance, including the unpaid amount.
  Year detail shows both scheduled installments and the unpaid portion.
- **Savings overflow:** contributions that cannot land continue to the next
  savings-policy step. The default sweep uses a non-registered account when available
  and otherwise retains the surplus as idle cash. Savings steps accept whole
  cents and round down when a step cap or shared contribution room binds.
  Without a named cash account an explicit cash step can deposit into idle cash.
- **Employment RRSP tax and cash flow:** landed employer deposits are taxable
  employment benefits with an equal modeled RRSP deduction and flow directly
  into the RRSP. Landed personal employment deposits also qualify for a modeled
  deduction, and so does the personal part of every savings-policy RRSP deposit.
  Employee payroll costs, credits and enhanced CPP deductions can change with
  the employer benefit. Legacy surplus matching is reconciled after payroll
  and income tax, including changes to EI refund eligibility.
  CRA permits an employer to omit income-tax withholding on the benefit
  when it reasonably expects the employee to deduct it that year.
  [CRA taxable benefits and payroll guide](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/t4130/employers-guide-taxable-benefits-allowances.html)
- **Tax refund income:** a tax refund income adds non-taxable cash in the year
  it applies; it is not income for tax or GIS. A fixed refund uses the entered
  amount. With the full RRSP contribution option, the refund is the tax saved by
  deducting this year's available RRSP room beyond all RRSP deposits already
  deducted. Available room is the entered opening limit in the first projection
  year and 18% of the prior year's earned income (up to the annual limit) later.
  It applies only in salary years up to age 71, only while some RRSP account is
  unconverted (a RRIF takes no contributions), and is received in the same year
  rather than the following spring. With no RRSP account at all the refund is still
  modelled: it is a hypothetical deduction, not a deposit. The option does not deposit anything into an
  RRSP; an RRSP savings step models the contribution itself.
- **GIS sequencing:** GIS is evaluated on THIS year's income streams but the PRIOR
  year's RRSP/TFSA withdrawals (single-pass-y sequencing simplification).
- **Projection cash reserve:** the plan has no starting cash account, but cash is tracked
  in year results when surplus remains after a terminal mortgage-prepayment step or when
  no eligible investment account can receive it. The reserve earns no return and is
  available to meet later-year obligations before investment withdrawals.
- **Non-registered ACB (Task 14):** basis is tracked as an aggregate across all
  non-reg accounts. Because withdrawals distribute proportional to balance, the aggregate
  book/market ratio is exact under that distribution. `AccountPlan.bookValue` seeds
  current basis; if omitted, it defaults to market value for backwards compatibility.
  Contributions and net asset-sale proceeds enter at par. Market growth does not change
  basis; a total market wipeout resets basis to zero. Withdrawals consume basis pro rata
  to market (including when basis is above market); full liquidation consumes all basis
  and may realize a capital loss. Investment returns in non-registered accounts are all
  unrealized: no annual tax is charged on interest, dividends or fund distributions, and
  reinvested distributions do not raise the basis. Tax and OAS recovery and GIS income
  appear only when you withdraw, so a portfolio that pays taxable income today is taxed
  later than in real life (roughly $3,500 to $5,000 a year on $500,000 yielding 2.5%).
  Eligible dividends are not supported at all. [CRA T4037](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/t4037/capital-gains.html)
- **Capital losses:** realized losses can offset realized gains in the same modeled year,
  but taxable capital gains floor at zero and unused losses are not carried forward or
  applied against ordinary income. This is a v1 single-year approximation.
- **Non-reg draws carry their own gains tax:** in the deficit branch, each non-reg
  draw is grossed up to deliver the requested net amount after its own realized-gain
  tax. RRSP and non-reg draws price their incremental tax against the running liability,
  including earlier gains and mandatory or proactive RRSP draws. Losses offset current
  year gains only. TFSA withdrawals are tax-free.
- **Mortgage-prepay step:** prepayments are capped at the debt remaining after scheduled
  payments. The step is terminal in the savings policy: the first applicable
  prepayment ends the walk, so a later prepayment or investment step never sees the
  same debt again, and leftover surplus is kept as uninvested projection cash. A
  prepayment skipped because there is no mortgage balance is not terminal. `untilAge` is inclusive: a step remains active at its
  specified age and stops in later years.
- **Investment return floor:** account market values cannot fall below zero. Returns at
  or below -100% wipe out the affected holdings; larger losses do not create negative
  assets.
- **Plan assets:** every asset, including `kind: "other"`, appreciates annually at its
  entered rate and contributes to net worth. `balances.home` remains the aggregate of
  primary homes; `balances.otherAssets` reports other assets and is an additive optional
  result field for older consumers. An asset leaves its balance in its configured sale
  year, and net sale proceeds (after entered sale costs) are available that year in
  non-registered holdings or projection cash. Primary-home sales are assumed designated
  for all years owned, so their gains are exempt; their net proceeds repay the mortgage
  first. Other-asset gains after sale costs use the initial entered value as a cost-base
  proxy and are taxed at the 50% inclusion rate. The model omits asset-specific cost
  base, depreciation/recapture, or capital-loss carryovers; asset-sale losses do not
  reduce taxable income. [CRA principal-residence folio](https://www.canada.ca/en/revenue-agency/services/tax/technical-information/income-tax/income-tax-folios-index/series-1-individuals/folio-3-family-unit-issues/income-tax-folio-s1-f3-c2-principal-residence.html)
- **Realized gains count as GIS income:** prior-year taxable capital gains feed
  the GIS income test (with the employment exemption unchanged) — GIS for tax
  year N is computed from tax year N-1 income, matching the existing
  prior-year-withdrawals sequencing. The amount is the same one used for income
  tax: asset-sale gains and non-registered withdrawal gains are combined, losses
  from withdrawals offset gains in the same year, the net floors at zero, and 50% is
  included. A sale whose proceeds go straight to idle cash therefore reduces the
  next year's GIS like any other realized gain.

## Cash accounts

Named cash accounts (chequing/savings) are a fourth account type, `type: "cash"`,
distinct from both the registered/registered-like investment accounts and the
floating idle-cash pool that absorbs surplus after a terminal mortgage
prepayment. A cash account takes an optional fixed nominal `interestRate`
(default 0%) and never an `assetMix`: it has no market exposure in any
simulation mode (deterministic, Monte Carlo and historical) — the market return
series, including its cash-class rate, is applied only to invested accounts.

- **Interest timing:** annual interest accrues on the account's OPENING balance
  and is credited before that year's flows, so the same year's withdrawals may
  draw it. Interest compounds only through the credited balance.
- **Taxation (CRA):** interest is ordinary income, taxed in the year credited as
  part of the fully-taxable income bucket — never capital gains; principal is
  never taxed. Source: CRA Line 12100, "Interest and other investment income
  form part of your total income"; bank interest is reported annually as "paid
  or credited" (canada.ca, page dated 2026-01-20, consulted 2026-11-13).
- **Counted once:** the interest appears as the account credit and as taxable
  income, and is not also added to spendable income; `YearResult.cashInterest`
  (top-level, optional) reports it, `income` does not.
- **GIS:** the prior year's cash interest counts in the GIS income test
  (`prevCashInterest`), mirroring prior-year realized gains; principal
  withdrawals do not.
- **Savings deposit order:** a savings step with a destination account
  (`accountId`) lands entirely in that account; it is skipped in years when the
  account is missing, of another type, or (for an RRSP) already converted.
  Steps without one are proportional to balances after withdrawals (before
  targeted deposits land), with the first account used when all are empty.
  Employment deposits go to their selected accounts. Withdrawals and direct
  asset-sale transfers remain proportional by balance.
- **Withdrawal order:** a plan's `withdrawalOrder` contains tfsa/nonreg/rrsp
  exactly once each, plus optional cash once. When named cash accounts exist and
  the stored order predates cash, the engine draws cash first (most-liquid
  fallback); an order that positions cash explicitly is respected verbatim. The
  floating pool remains consumed first, as before. Cash principal draws carry no
  tax (interest was taxed at the year's opening).
- **Result fields (all optional, absent for legacy plans):** `withdrawals.cash`,
  `contributions.cash`, `savings.cash`, top-level `cashInterest`,
  `cashAccounts` (year-end named-account balances). `balances.cash` remains the
  floating pool PLUS the sum of named cash accounts, counted once; net worth
  likewise adds named cash exactly once. Old saved plans without cash accounts
  produce byte-identical results to the pre-cash engine.

## Benefit receipt toggles (`Scenario.benefits`)

`Scenario.benefits = { cpp, oas, gis }` (all booleans) — **absent means every
configured benefit is enabled**. The flags only GATE income streams the user actually configured:
no entitlement income is ever invented. `cpp: false` / `oas: false` zero the
corresponding configured streams (they are not reclassified as other income).

**GIS requires OAS (primary source, canada.ca — "Guaranteed Income Supplement"
page, page dated 2026-10-28, consulted 2026-11-13):** GIS "is available to Old Age
Security (OAS) pensioners with low income" and "To qualify for the GIS, you must also
qualify for OAS." The projection calculates GIS from age 65 onward when GIS is
enabled and the plan pays positive gross OAS that year. During an OAS deferral,
or in any year with no OAS payment, projected GIS is zero.

**OAS recovery tax self-zeroes when OAS is off (canada.ca — "Old Age Security
recovery tax" page, consulted 2026-11-13):** the recovery tax is 15% of income over
the threshold, recovered from OAS payments, and "cannot be more than the amount of
OAS benefits you receive." The engine already caps clawback at OAS received
(`simulate.ts`: `min(oasReceived, oasClawback(taxable))`), so `oas: false` zeroes the
clawback with no new law function.

## Tax-minimizing withdrawal strategy (`withdrawalStrategy: "tax-minimizing"`)

Absent (or `"manual"`) means the configured `withdrawalOrder` runs exactly as before
(legacy, byte-identical). With `"tax-minimizing"`:

- **Planning happens once per run** from deterministic known assumptions (the
  scenario's own return assumptions — never Monte Carlo noise, never future paths).
  The chosen policy stores a target identifier. Every deterministic, Monte Carlo,
  and historical path calculates the dollar target from that projection year's
  indexed tax tables and uses current-year information to calculate the draw.
  The comparison metadata describes the deterministic planning run.
- **Candidate grid (bounded, reproducible, evaluated by full simulates):** proactive
  RRSP draws above the mandatory RRIF minimum fill the year's taxable income to one
  of — 0 (defer), federal basic personal amount, first federal bracket top, second
  federal bracket top, OAS recovery threshold − $1 — five candidates in fixed
  ascending order, each priced through the existing tax/GIS/clawback functions.
  Planning therefore costs exactly 6 simulates once per run (measured: a 50-run
  Monte Carlo with planning took ~19 ms vs ~10 ms manual — an ~9 ms one-time cost).
- **Objective:** total projected income tax through `endAge` only; estate and future
  tax are excluded by design. GIS is not part of the objective: a proactive RRSP draw
  that fills the basic personal amount or a bracket can cost 50 to 75 cents of GIS per
  dollar, far more than the tax it saves, and the planner still picks it whenever total
  tax falls. Review the planned draws of any plan that receives GIS. Heuristic over a bounded grid — no guaranteed global
  optimum.
- **Safety:** if the manual baseline is feasible, a candidate is selected only if it
  is feasible AND strictly lowers total tax (`status: "optimized"`); otherwise manual
  is retained (`status: "manual-retained"`). If manual is infeasible, only fully
  funded successful candidates are eligible (lowest-tax one wins); if none is
  feasible, manual is retained and reported as `status: "no-feasible-policy"` with an
  empty planned schedule — **a failed plan is never chosen for an earlier tax drop**.
  A feasible candidate chosen over a failed manual baseline may cost more tax; the
  comparison fields disclose that. No arbitrary wealth floor; final net worth is
  disclosed, not optimized.
- **Circular-redeposit guard:** in a year with a planned proactive draw,
  ordinary employee RRSP savings steps are suppressed. An eligible legacy match
  can use after-tax surplus available without the proactive draw, up to what
  remains after earlier policy steps. Employment RRSP deposits use wages before
  withdrawals. TFSA, non-registered, cash and mortgage steps continue on their schedules.
- Planned draws are taxed like any RRSP withdrawal and count as GIS income the
  following year via the standard prior-year withdrawal channel.

## Plan limits

- **Projection horizon:** the projection end age may be at most 120 (`MAX_END_AGE` in the engine). The profile form, JSON import and engine validation all reject larger values, so one mistyped age cannot allocate an unbounded return series.
- **Non-negative amounts:** income and expense amounts must be ≥ 0 and growth rates ≥ -100%; validation rejects negative values, so the cashflow view has no reversal or offset handling (a saved run containing a negative flow is shown as unavailable for that year).
- **One mortgage:** a plan may contain at most one mortgage; the simulator models a single mortgage, so import rejects plans with more.
- **Unique IDs:** imported plan entries must have unique IDs within each section (accounts, assets, debts, incomes, expenses, savingsPolicy), and scenarios must have unique IDs, so edits and removals cannot affect several rows.
