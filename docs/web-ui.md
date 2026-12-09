# RetirePlan web UI

From the repository root, install dependencies and start the local app:

```sh
npm install --cache .npm-cache
npm run dev -w @retire-plan/web
```

Open the loopback URL printed by Vite, normally `http://127.0.0.1:5173/`.
The application has no server account or external data service. Plan data stays in
the browser on this device. Different browser profiles and origins have separate
local workspaces.

## Working with a plan

The first launch opens the built-in sample plan. On **Plan**, edit the profile,
accounts, assets and debts, income, expenses, and savings policy. Account rows
apply valid edits automatically; each section heading has a single "+" button (a dropdown of
types where there are several, such as account type or income kind) that creates a valid
starting row ready to edit. Other editors use their Save/Add buttons. Invalid values remain in the editor
with an explanation and do not become a projection input. Ages and years are whole
numbers; asset mixes must total 100%. Non-registered accounts optionally accept
cost basis (ACB); blank leaves the engine's default intact.

Retirement age in **Plan** edits the base projection setting. An employment
stream with **Until retirement** checked pays through the year before the
retirement age used by the run. New salaries and the built-in sample start
with this option checked. Existing fixed and ongoing streams can be linked
by editing the income entry.

Enter the birth year; current age is calculated as the current calendar year minus
birth year. It represents the age reached during that year because the app does
not collect a birthday. Age is refreshed when opening or importing a workspace.
Draft edits are marked until applied; the separate local save indicator confirms
when the latest applied workspace has actually finished saving on this device.
If an account has an invalid partial edit (for example, its mix temporarily does
not total 100%), its last valid values stay in the plan until the errors are fixed.

Open **Settings** (gear icon in the header) to set the plan file (export/import JSON), retirement age, base return assumptions,
withdrawal order, benefit choices, and withdrawal strategy. These settings persist with the workspace and JSON backup.
Scenarios inherit base settings unless they have an explicit override; scenario editors can reset benefit and strategy choices
to the base settings. Older saved scenarios without these fields retain the legacy behavior: configured benefits are enabled
and withdrawals use the manual account order.

CPP and OAS switches include or exclude configured income streams. Their amounts and start/end ages are entered under Plan →
Incomes; switches do not create benefit amounts. GIS is modeled by the engine and its control is disabled when OAS is off,
consistent with the [Service Canada eligibility conditions](https://www.canada.ca/en/services/benefits/publicpensions/old-age-security/guaranteed-income-supplement/eligibility.html).
The model uses simplified GIS assumptions, documented in the assumptions registry.

**Tax-minimizing planning** selects a bounded proactive RRSP withdrawal policy intended to reduce total modeled income tax
through the plan's end age, excluding estate taxes. Required RRIF minimums and spending needs remain part of the projection.
Results compare the planned policy with manual account order for total tax, net worth, success, and modeled GIS. This is a
heuristic, not a global optimum. For Monte Carlo and historical runs, the policy is planned once under deterministic assumptions
and reused across paths; actual taxes, net worth, and benefits can differ by path.
The planner only selects candidates that meet retirement success and have finite, zero shortfall in every modeled year,
including pre-retirement years. If none does, it retains the manual order and reports that no fully funded tested policy
was found. If the manual baseline is not fully funded but a candidate is, the selected plan's
tax can exceed the failed baseline; the comparison calls out that difference.
In years with a planned proactive draw, employee RRSP savings-policy steps are skipped to avoid withdrawing and redepositing
the same funds; employer-match RRSP deposits and other savings rules can still apply, and remaining surplus follows those rules
or is retained as cash. If manual order is infeasible but the selected policy succeeds, their tax totals are not an apples-to-apples
tax-saving comparison.

On **Projection**, press **Run projection** to create a result snapshot. The run
selector, status, and analysis summary sit above **Charts** and **Cashflow**.
Running from Plan or Scenarios opens Projection on the saved tab, which defaults
to Charts. Results are marked stale after an input change until you run again.

**Charts** shows the dashboard charts for the selected run. The **Chart settings**
gear controls which charts appear.

Hover or tap a chart to see its values at a selected age. With a chart focused,
use the arrow keys, Home, or End to select an age and hear its values. Other
dashboard charts mark the same age when they have data for it. In Compare, the
marker is shared by the scenarios in the same chart row. The tooltip opens to
the left of the marker when it runs out of room on the right.

**Cashflow** contains the year-by-year table and a Sankey diagram. Expand an age
in the table for its events, warnings, and detailed amounts. Use the
**Table settings** gear beside the table to choose
columns. The diagram's **Start year** and **End year** are inclusive and affect only
the diagram. A failed plan still displays every projected year. **Jump to failing
year** opens Cashflow and focuses the disclosure for that year.

**Show in today's dollars**, above the tabs on Projection and Compare, divides
each year's amounts by (1 + inflation) for every year after the first projection
year. Inflation defaults to 2% and can be edited. Ages, rates and success
results do not change. In the Sankey, idle cash loses real value between years;
that loss appears as **Inflation on idle cash**. The tax strategy panel's
lifetime tax and GIS totals stay nominal and are labeled.

The active tab, chart visibility, table columns, diagram year range, and dollar
basis autosave with the workspace and are included in JSON exports.

On **Scenarios**, create named variations and run them. **Compare** selects stored
runs and an optional baseline to show differences and net-worth curves. Up to 20
run snapshots are kept during the current session; inputs and scenarios persist,
but cached runs do not survive reload. **Assumptions** provides a searchable copy
of the engine's documented conventions and known simplifications.

## CPP and OAS estimator

The **CPP & OAS estimator** is a seven-step tutorial that estimates your CPP and OAS
and writes the result into the plan's income streams. Open it from **Plan → Incomes**
(**Estimate CPP & OAS step by step**) or from the link in the CPP/OAS amount guide
inside an income entry. In the setup wizard, adding a CPP or OAS income shows an
**Estimate it step by step** prompt. There the tutorial reads and changes the setup
draft, and nothing is stored until you finish the wizard; cancelling the wizard leaves
the saved plan unchanged.

The steps are:

1. **Before you start** explains what CPP and OAS are and what to have ready, with a
   link to the Statement of Contributions in My Service Canada Account.
2. **Contribution history** takes your earnings by pasting rows from the Statement of
   Contributions, by a quick estimate (start age and a share of the maximum), or by a
   year-by-year table. Rows that cannot be read are reported with their line numbers.
   Empty history needs explicit confirmation.
3. **Future work** sets the age you stop contributing and your expected earnings as a
   share of the YMPE or a yearly dollar amount, prefilled from the plan's employment
   income, and a wage growth rate (default inflation plus 1%).
4. **Optional adjustments** lists up to 20 children for the child-rearing provision,
   each with a primary-caregiver checkbox. It shows whether the provision changes your
   estimate. Only checked children are used and saved. Disability is not modelled.
5. **CPP start age** compares ages 60 to 70 in a table and chart (monthly amounts in
   today's dollars, with the component breakdown) and shows the break-even age against
   starting at 65.
6. **Old Age Security** takes years of residence in Canada, whether you live there, and
   the start age (65 to 70). It shows the 65–74 and 75+ amounts, eligibility, and a
   recovery-tax warning based on scheduled taxable income.
7. **Review and apply** shows today's-dollar and start-year amounts and what Apply will do.

**Apply** updates both the CPP and OAS income streams in one step, using these targeting
rules. If a stream is already linked from your last estimate, it is updated. Otherwise,
if the plan has exactly one unlinked stream of that kind, or the entry you opened the
tutorial from is one, that stream is updated. Otherwise a new stream is added. The review
step lets you choose another existing stream or a new one. The stream receives the start
age, the nominal start-year amount and a raise rate of 2%. If the OAS estimate is not
eligible, a targeted OAS stream is set to $0 and no new stream is created. A claim age
after a stream's end age clears that end age. Running Apply again updates the same
streams instead of duplicating them.

**Close** (or Escape) saves your answers, but never changes the income streams. If an
answer is not valid, the dialog stays open and offers to discard the unsaved answers.
Saved answers are part of the plan and its JSON backup. When you reopen the tutorial,
every step is prefilled from them. Annual earnings are re-indexed from the year they
were saved at the saved wage growth, so they stay in current dollars. Estimates are
informational and not an entitlement decision. See the
[assumptions](assumptions.md) for what is modelled.

## Appearance (light and dark theme)

**Settings → Appearance** offers **System** (default, follows the device's
`prefers-color-scheme` live), **Light** and **Dark**. The choice is a per-device
display preference stored in `localStorage` (`retire-plan:theme`), not in the
workspace: it is not part of a plan and is not included in JSON export/import. An
unknown or unreadable stored value falls back to System, and the choice still
applies for the session if storage is blocked.

The resolved theme is set as `data-theme="light|dark"` on `<html>`; an inline
script in `index.html` sets it before first paint to avoid a flash. All colours are
CSS variables in `src/theme.css` (dark overrides live under
`:root[data-theme="dark"]`, which also sets `color-scheme` for native controls).
Chart, Sankey and compared-scenario series colours are `--chart-*` variables with
lighter tints in dark, so new components must use tokens, not literal colours.
Printing always uses the light theme.

## Saving, backup, and recovery

Applied changes autosave after 800 ms to IndexedDB database `retire-plan` (layout
version 1). The live workspace and up to three recovery backups use separate
object stores. The save indicator shows unsaved or saving edits, and reports errors. When the tab is
hidden or closed, a valid edit still waiting for the 800 ms delay is written at once,
and closing or reloading the tab asks for confirmation until the latest edit is saved.
There is no cloud
sync; export a JSON backup to move or retain a workspace outside this browser.

The saved plan carries a revision that each save increments. If the same plan is
open in two tabs and another tab saves or imports first, a tab holding an older
revision does not overwrite it: its save is refused, the indicator says the plan
changed in another tab, and its edits stay in that tab only. Export a JSON copy from
Settings, then use **Reload tab** to continue from the saved plan.
The persisted metadata timestamp updates on save; metadata shown in an open
session retains its loaded timestamp until the workspace is reopened.

**Export JSON** downloads a versioned workspace file. **Import JSON** validates the
file and shows a preview before **Replace workspace**. Replacement saves a backup
first and offers **Restore previous**. Invalid and newer-version files do not
replace the current workspace; their original text remains available for
inspection and copying.

An unreadable saved row opens a recovery screen. Restore an available backup,
download the untouched raw data, or start with the sample plan after making a
backup. Storage failures can be handled with an explicitly selected session-only
workspace. A row written by a newer RetirePlan is never replaced by this version: the
screen says so and offers only the raw download and session-only use. Failed recovery
attempts leave existing backups untouched. Clearing the browser's site data removes
local plans and backups.

## Checks and current scope

```sh
npm test -w packages/engine
npm test -w apps/web
npm run typecheck -w packages/engine
npm run typecheck -w apps/web
npm run build -w apps/web
```

Deterministic, Monte Carlo, and historical projections are supported. Monte Carlo settings
include run count, seed, and annual standard deviations; the results show success
probability and final-wealth percentiles separately from one coherent seeded path
used for the charts and year table. Historical mode replays complete rolling windows
of the JST R.6 USA equity/bond/bill series (1872–2020); the selected year is the
earliest source-window start. U.S. return rates are measured in nominal USD and
applied as a non-Canadian proxy; no CAD/USD conversion or currency-return effects
are modeled. Existing Canadian/Ontario tax and benefit assumptions remain in effect.
Historical results show ensemble success
probability and final-wealth percentiles, plus one coherent actual window nearest the
median final net worth; percentile values are never combined into a synthetic annual
path. Source years map to plan ages, while household tax/calendar years continue to
use the birth year. The bundled dataset is CC BY-NC-SA 4.0 and restricted to
noncommercial use; `packages/engine/data/historical/` includes attribution, license,
coverage/method notes, and a reproducible extraction script. CSV/print-file export is
also deferred; ordinary browser printing uses the projection's print stylesheet.
The engine owns all financial arithmetic; the UI formats results and compares
snapshots.
