/**
 * Assumptions & simplifications registry (plan Task 9, Lane E).
 *
 * SOURCE OF TRUTH: docs/assumptions.md — this registry mirrors its current sections
 * (2026-11-10). Keep-in-sync rule: a new engine assumption lands in BOTH files in the
 * same change (reviewer checklist). Any doc edit re-syncs this list.
 */

export interface AssumptionEntry {
  id: string;
  title: string;
  category: "exact" | "approximation" | "deferred";
  since: string;
  body: string;
}

export const TAX_MINIMIZING_STRATEGY_HELP =
  "A bounded planning heuristic requires full funding in every modeled year, then prioritizes total income tax through your end age. In years with a planned RRSP draw, ordinary personal RRSP savings steps are skipped. Employment RRSP deposits are settled from wages before draw pricing. A legacy savings match can use surplus calculated before the planned draw in years without an overlapping company deposit from an employment RRSP setup. GIS is not part of the objective, so a planned draw can cost more GIS than it saves in tax. Stochastic outcomes can differ from the planning comparison.";

export const ASSUMPTIONS: AssumptionEntry[] = [
  {
    id: "mortgage-rate-convention",
    title: "Mortgage rate is nominal, compounded semi-annually",
    category: "exact",
    since: "v1",
    body: "The nominal annual rate uses semi-annual compounding and is converted to 12, 26, or 52 payments per year with (1 + rate/2)^(2/k) − 1. This is the Canadian quoted-rate convention selected for the model; Interest Act s.6 requires the mortgage to disclose yearly or half-yearly calculation.",
  },
  {
    id: "negative-amortization",
    title: "Negative amortization warns, never blocks",
    category: "approximation",
    since: "v1",
    body: "If a mortgage payment cannot cover the month's interest the balance rises; the stepper emits a warning for the year. The plan continues to run.",
  },
  {
    id: "oas-recovery-cap",
    title: "OAS recovery tax is capped at the OAS actually paid",
    category: "exact",
    since: "v1",
    body: "The OAS repayment equals 15% of the excess of net income over the threshold, capped at the OAS amount actually received that year. If OAS has not started, no recovery tax is charged even above the threshold.",
  },
  {
    id: "ontario-tax-credits",
    title: "Ontario tax includes age, pension, LIFT, and health premium amounts",
    category: "approximation",
    since: "v5",
    body: "Ontario tax includes indexed age and pension amounts and the $300 indexed tax reduction. LIFT uses individual income only because the model has one person, and its income test uses taxable income as a proxy. The Ontario Health Premium and LIFT parameters stay at their 2026 values in projected years. The $150,000 and $220,000 Ontario tax brackets stay fixed while lower thresholds index. The federal and Ontario pension income amounts apply only to eligible RRIF withdrawals at age 65 or older: the RRIF minimum plus the converted-account share of any extra RRSP draw. Plain RRSP lump sums from unconverted accounts, CPP and OAS do not qualify, and income entered as Other never qualifies because the plan has no pension marker (a defined-benefit pension loses up to about $370 a year of credits). The reported marginal rate adds $100 of RRSP withdrawal and treats it as further eligible RRIF income at 65+, so it can be lower while eligible income is under the $2,000 federal ($1,796 Ontario) cap. When the RRSP balance left after the minimums is under $1.00, the converted share is 0, so a dust balance counts as no balance and cannot swing the marginal rate. Not modeled: the Canada Groceries and Essentials Benefit, Ontario Trillium Benefit, Canada Workers Benefit, Ontario GAINS and Seniors Care at Home credit (roughly $1,500–$2,500 a year for a low-income retiree), the federal alternative minimum tax, and medical, donation, disability and caregiver credits.",
  },
  {
    id: "oas-gis-latest-quarter",
    title: "OAS and GIS use the October–December 2026 amounts, held flat",
    category: "approximation",
    since: "v5",
    body: "The latest published quarter is used for every projected year; the January 2027 increase is announced without dollar amounts. The OAS you enter is taken as the 65–74 rate, and the engine adds the permanent 10% increase from age 75. If you enter the 75+ amount for a start age of 75 or later, the 10% is added a second time. GIS counts the first $5,000 of employment income as exempt and 50% of the part between $5,000 and $15,000, and tapers the top-up (25 cents per dollar above $2,000). The top-up amount ($177.00 a month) is derived from the published cut-offs, so the GIS cut-off is about 0.1% under the published figure. Spouse status and quarterly timing remain simplifications. The OAS and GIS maximums stay flat in nominal dollars while the OAS recovery threshold is indexed and your income streams grow at their own raise rates; the real maximums and GIS cut-offs follow the CPI each quarter, so a long projection overstates the loss of GIS (at 2% a year the GIS maximum would be about $16,700 after 10 years, against $13,667 here). GIS employment income is counted net of the full CPP and EI withholding, but the law deducts only enhanced CPP and CPP2, so GIS is overstated by up to about half of base CPP and EI for a working 65–69-year-old earning above $15,000. RRSP deductions are not subtracted from GIS income either.",
  },
  {
    id: "projection-year-tax-indexation",
    title: "Per-year tax indexation is extrapolated from the base table",
    category: "approximation",
    since: "v1",
    body: "For age a the tax year is birthYear + a; the federal (2.0%) and Ontario (1.9%) factors scale indexed brackets, credits, Ontario surtax thresholds and the OAS recovery threshold from the 2026 base table. Federal BPA maximum/minimum values and the 29%/33% bracket phase-down thresholds index; Ontario's $150,000 and $220,000 thresholds stay fixed. Ontario age and pension amounts and tax-reduction basic amount index; LIFT and Health Premium values do not. The federal pension income amount stays at its statutory $2,000 cap. Because indexed thresholds eventually overtake the fixed ones (Ontario's second threshold passes $150,000 around 2044, the third passes $220,000 around 2066), every bracket table is made non-decreasing after indexation: each threshold is the larger of itself and the one before it, so a band whose start has passed the next fixed threshold collapses to zero width. This is a modelling choice; the law does not define it. Annually announced parameters (RRIF factors, TFSA/RRSP limits, OAS/GIS maximums) stay at base-table amounts — future announcements are not forecast. The 2027 federal indexation is already published as 2.6% (BPA $16,879, OAS recovery threshold $97,801) but 2.0% is used, so thresholds are about 0.6% low from 2027 on.",
  },
  {
    id: "payroll-year-specific",
    title: "Payroll rates and ceilings follow the published year, then hold flat",
    category: "approximation",
    since: "v5",
    body: "CPP base and first-additional rates, the EI rate, the YMPE, YAMPE and EI maximum use the published values for the projected calendar year (2026 and 2027: CPP base 4.95% then 4.75%, first additional 1.00%, EI 1.63% then 1.64%). Later years hold the 2027 values flat, since no forward values are official. The base CPP credit and the enhanced CPP deduction follow the year's rates. The CPP2 rate, basic exemption and EI refund threshold stay at base-table values. The ceilings stay flat from 2028 while the Plan tutorial's CPP and OAS estimators grow the YMPE at a wage-growth rate, so estimated pensions and payroll deductions follow different earnings paths; for a worker above about $77,000 in the 2040s, CPP and EI withholding can be understated by roughly $1,500–$3,500 a year. The 2027 CPP rate is published only as a combined 5.75%, so the 4.75% base and 1.00% first-additional split is an inference.",
  },
  {
    id: "rrif-prescribed-factors",
    title: "RRIF minimums use the official 'All other RRIFs' factor chart",
    category: "exact",
    since: "v1",
    body: "CRA prescribed factors, ages 71–94, with the 20% factor from age 95 onward, and 1 / (90 − age) for an account converted before 71. Qualifying and legacy RRIF columns are not modeled. The factor is chosen by age at January 1 (the plan stores only the birth year, so this is the projection age minus 1, which assumes the birthday falls after January 1), and the minimum is the opening balance times that factor. The first minimum falls in the year after the RRSP converts; the conversion age is the account's setting (default 71, allowed 55–71, a plan bound rather than a CRA rule).",
  },
  {
    id: "rrsp-room-in-year",
    title: "RRSP room starts from the entered opening limit",
    category: "approximation",
    since: "v1",
    body: "The optional first-year opening room is the RRSP deduction limit on the CRA notice of assessment; absent means zero. Deposits use that room and only go to accounts not yet converted to RRIF. At year end the model carries forward unused room and adds 18% of gross employment plus taxable employer RRSP benefits, up to the annual limit, while age is 71 or younger. CRA uses prior-year earned income, so this year's room is available next year. Group RRSP deposits do not generate pension adjustments. With no opening limit, first-year room is zero: an RRSP savings step or employment deposit then lands nothing that year. The projection warns once, suggesting you enter the limit from your notice of assessment, but only when the empty room is what stopped a deposit: with no surplus to save there is no warning. TFSA room is seeded at the full cumulative $109,000 for anyone 18 or older, whatever the real eligibility year, past contributions or existing TFSA balance (born in 1996 the real figure is about $83,500, and a $90,000 TFSA balance leaves about $19,000 of room), so a TFSA step can shelter more than the law allows. The RRSP and TFSA annual limits also stay at their 2026 values although 2027 is published ($35,390 and $7,500).",
  },
  {
    id: "rrif-minimum-tax",
    title: "RRIF minimum pricing is included in the year's funding decision",
    category: "approximation",
    since: "v1",
    body: "The mandatory RRIF minimum's marginal tax is priced into the year's obligation, so a year funded only by the minimum lands in the branch it really belongs to.",
  },
  {
    id: "deficit-gross-up",
    title: "RRSP deficit draws are grossed up to their own tax",
    category: "approximation",
    since: "v1",
    body: "RRSP draws iterate to a self-consistent gross amount (draw = need + its own marginal tax); any residual after convergence is drawn, taken from the next account in the withdrawal order, or recorded as shortfall.",
  },
  {
    id: "final-mortgage-year",
    title: "Final mortgage cash is capped at balance plus interest",
    category: "approximation",
    since: "v1",
    body: "A partial final mortgage year does not bill payments that were never due.",
  },
  {
    id: "unmatched-policy-steps",
    title: "Savings steps aimed at absent account types are skipped",
    category: "approximation",
    since: "v1",
    body: "A step targeting an account type the plan does not hold is skipped; its money stays in the surplus default. Unallocated surplus defaults to non-registered only when a non-registered account exists.",
  },
  {
    id: "employer-rrsp-match",
    title: "Employment RRSP deposits use wages and shared room",
    category: "approximation",
    since: "v1",
    body: "Employment RRSP deposits go directly to the selected, unconverted account before surplus is allocated and follow the employment schedule. Percentages use raised base salary before bonus. The personal amount uses net wages before household bills; company deposits and matches are taxable employment benefits with an equal RRSP deduction and count for enabled CPP and EI under the withdrawable group RRSP assumption. The personal amount is limited by net wages: wages less payroll deductions and less only the extra income tax the wages cause (other income, a sale gain and cash interest count in both tax calculations, RRSP withdrawals in neither); the amount is searched by whole cents and assumes a larger deposit never becomes affordable once a smaller one is not. Employment deposits use shared opening room first. Every landed policy RRSP employee deposit is also deducted in the same modeled year; because that tax reduction changes available surplus, the policy allocation and deduction iterate from zero to the least fixed point (up to 50 passes).",
  },
  {
    id: "tax-refund-income",
    title: "Tax refunds are non-taxable cash in the same year",
    category: "approximation",
    since: "v1",
    body: "A tax refund income adds non-taxable cash in the year it applies and is not income for tax or GIS. With the full RRSP contribution option, the refund is the tax saved by deducting this year's available room beyond all RRSP deposits already deducted. Available room is the entered opening limit in the first projection year and 18% of prior-year earned income (up to the annual limit) later. It applies only in salary years up to age 71 and only while some RRSP account is unconverted (a RRIF takes no contributions); with no RRSP account at all it is still modelled, as a hypothetical deduction rather than a deposit. It arrives in the same year, not the following spring. The option does not deposit anything into an RRSP; add a savings step to model the contribution.",
  },
  {
    id: "gis-sequencing",
    title: "GIS uses this year's income but LAST year's withdrawals",
    category: "approximation",
    since: "v1",
    body: "GIS is evaluated on this year's income streams but the prior year's RRSP/TFSA withdrawals — a single-pass sequencing simplification. Prior-year realized capital gains also feed the GIS income test.",
  },
  {
    id: "projection-cash-reserve",
    title: "Cash is tracked even without a starting cash account",
    category: "approximation",
    since: "v1",
    body: "Cash appears in year results when surplus remains after a terminal mortgage-prepayment step or when no eligible investment account can receive it. The reserve earns no return and funds later-year obligations before investment withdrawals.",
  },
  {
    id: "nonreg-acb",
    title: "Non-registered basis (ACB) is aggregate across accounts",
    category: "approximation",
    since: "v1 (Task 14)",
    body: "Basis is tracked as an aggregate; flows distribute proportionally to balance so the book/market ratio is exact under that distribution. AccountPlan.bookValue seeds current basis; omitted defaults to market value (no embedded gains assumed). Contributions and net asset-sale proceeds enter at par. Market growth does not change basis; a total market wipeout resets basis to zero. Withdrawals consume basis pro rata, including when basis exceeds market; full liquidation may realize a capital loss. CRA T4037 treats ACB as cost and does not add unrealized growth. All non-registered returns are treated as unrealized: no annual tax is charged on interest, dividends or fund distributions, and reinvested distributions do not raise basis, so a portfolio that pays taxable income is taxed later than in real life (roughly $3,500–$5,000 a year on $500,000 yielding 2.5%). Eligible dividends are not supported.",
  },
  {
    id: "capital-losses",
    title: "Losses offset same-year gains only",
    category: "approximation",
    since: "v1",
    body: "Realized losses can offset realized gains in the same modeled year; taxable capital gains floor at zero and unused losses are not carried forward or applied against ordinary income.",
  },
  {
    id: "nonreg-draw-gains-tax",
    title: "Non-reg draws carry their own gains tax",
    category: "approximation",
    since: "v1",
    body: "In the deficit branch each non-reg draw is grossed up to deliver the requested net amount after its own realized-gain tax; the charged tax is folded component-wise into annual tax. TFSA draws carry no tax.",
  },
  {
    id: "mortgage-prepay-step",
    title: "Mortgage prepay is terminal; leftover stays as projection cash",
    category: "approximation",
    since: "v1",
    body: "Prepayments are capped at the debt remaining after scheduled payments; the step is terminal in the savings policy. untilAge is inclusive: the step stays active at its specified age and stops later.",
  },
  {
    id: "investment-return-floor",
    title: "Account values cannot fall below zero",
    category: "approximation",
    since: "v1",
    body: "Returns at or below −100% wipe out the affected holdings; larger losses never create negative assets.",
  },
  {
    id: "plan-assets",
    title: "Other assets appreciate, sell at market value after sale costs",
    category: "approximation",
    since: "v1",
    body: "Every asset appreciates annually at its entered rate. In the configured sale year it leaves its balance. A primary-home sale is assumed designated for all years owned, so its gain is exempt; net proceeds repay the mortgage first, then any remainder goes to non-registered holdings or projection cash. Other-asset gains after sale costs use the initial value as a cost-base proxy and the 50% inclusion rate. Asset-specific cost base, depreciation/recapture and capital-loss carryovers are not modeled; asset-sale losses do not reduce taxable income. CRA principal-residence folio S1-F3-C2.",
  },
  {
    id: "realized-gains-gis-income",
    title: "Realized capital gains count in the GIS income test",
    category: "approximation",
    since: "v1",
    body: "Prior-year realized capital gains feed the GIS income test (with the employment exemption unchanged), following the existing prior-year-withdrawals sequencing.",
  },
];
