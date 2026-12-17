# RetirePlan

[![Buy me a coffee](https://img.buymeacoffee.com/button-api/?text=Buy%20me%20a%20coffee&emoji=&slug=lucavgobbi&button_colour=FFDD00&font_colour=000000&font_family=Cookie&outline_colour=000000&coffee_colour=ffffff)](https://www.buymeacoffee.com/lucavgobbi)

A Canadian retirement planning app for Ontario residents. It pairs a deterministic TypeScript simulation engine with a React web interface. You can edit a plan, run year-by-year projections, compare scenarios, and read the modeling assumptions. All of it runs in your browser.

**Live app:** https://pages.gobbi.fyi/retire-plan/

> [!WARNING]
> **This project is fully vibe coded.** AI coding agents wrote essentially all of the code, tests, and documentation, with a human directing the work. It has a large test suite and was cross-checked against published government figures, but no financial professional has reviewed it. Treat it as a learning and exploration tool, not financial, tax, or legal advice. Verify anything important with official sources or a qualified advisor before acting on it.

## How it works

The app has no server and no account. Your data never leaves the browser.

```
┌──────────────────────────── browser ────────────────────────────┐
│                                                                 │
│  React UI (apps/web)  ──edits──▶  store (reducer)  ──autosave──▶ IndexedDB
│        ▲                              │                         │
│        │ results                      │ plan + scenario         │
│        │                              ▼                         │
│        └──────────────  Web Worker ── engine (packages/engine)  │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

1. **Plan.** You describe your situation: profile and birth year, accounts (TFSA, RRSP, non-registered, cash), assets and debts, incomes (employment, CPP, OAS, tax refunds, other), expenses, and savings policy. A tax refund income can be a fixed yearly amount, or estimated from your salary by assuming you contribute your full RRSP room each year.
2. **Scenario.** A scenario holds run settings: retirement age, return assumptions, withdrawal order or strategy, benefit toggles, and simulation mode. Named scenarios store only their differences ("deltas") from the base settings.
3. **Run.** The store sends the plan and scenario to a Web Worker, so long runs don't freeze the UI. The worker calls the engine.
4. **Engine.** `simulate()` steps through one year at a time. Each year it applies income, payroll deductions, savings and employer matches, mortgage payments, CRA RRIF minimums, withdrawals, and federal and Ontario tax. It also computes GIS, OAS recovery tax, TFSA and RRSP room, and investment returns. It returns a `YearResult` per age.
5. **Views.** The UI renders the results as charts, a cash-flow Sankey diagram, a year-by-year table, and side-by-side comparisons.

### Display options

- **Today's dollars.** Projection and Compare can show every amount in first-projection-year dollars instead of nominal dollars, discounted by an inflation rate you set (default 2%). A few lifetime totals from the tax-minimizing planner stay nominal and are labelled.
- **Linked chart hover.** Hovering, tapping, or keyboard-focusing an age on one chart marks the same age on every chart in the dashboard (per row in Compare). The tooltip opens on whichever side of the marker has room.
- **Appearance.** Settings → Appearance switches between System, Light, and Dark. The choice is stored per browser, not in the plan.

### Simulation modes

| Mode              | What it does                                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------------------------------- |
| **Deterministic** | Fixed annual returns for equity, bonds, and cash. Same inputs always give the same output.                       |
| **Monte Carlo**   | Many runs with randomized returns (seeded, so they're reproducible). Reports success rates and percentile bands. |
| **Historical**    | Replays actual US market returns (1872–2020) from a chosen starting year.                                        |

### Withdrawal strategies

- **Manual:** draws accounts in the order you configure.
- **Tax-minimizing:** the planner in `packages/engine/src/strategy/withdrawalPlanner.ts` tests a small, fixed set of rules for extra RRSP draws above the RRIF minimum. Each rule tops taxable income up to a different line: zero, the basic personal amount, a federal bracket top, or just under the OAS recovery threshold. The planner runs a full simulation for each rule and keeps the one that fully funds the plan with the lowest total income tax over the projection. If no rule beats the manual order, it keeps the manual order. It's a bounded heuristic, not a true optimizer.

### Saving and moving a workspace

Changes autosave to IndexedDB on the current browser and device. A pending edit is saved immediately when the tab is hidden or closed. If another tab has saved a newer version of the workspace, the save is refused and the app says so instead of overwriting it. **Export JSON** downloads a versioned workspace file containing plan fields, scenario deltas, and working settings. Keep exports when moving between browsers or devices.

**Import JSON** validates the file and shows a preview before replacing anything. Before it replaces your data, it saves a backup; **Restore previous** returns to that backup. The app keeps up to three backups. Each workspace file holds one plan. Imports are limited to 5 MiB and must pass the same rules as the editor: one mortgage, unique IDs within each section, an end age of at most 120, non-negative income and expense amounts, and growth rates of at least −100%.

If saved data can't be read, the recovery screen leaves it in place. It offers a raw JSON download, a valid backup when one exists, or the sample plan. If browser storage is unavailable, **Continue without local saving** opens a session without persistence.

## Repository layout

```
packages/engine/          Pure TypeScript simulation engine. No DOM, network, or storage.
  src/simulate.ts           The yearly stepper (the heart of the model)
  src/tax/                  Federal, Ontario, payroll (CPP/CPP2/EI), OAS recovery tax
  src/benefits/             CPP and OAS estimators, GIS, RRIF minimums
  src/accounts/             TFSA/RRSP room, non-registered cost basis, deposit flows
  src/returns/              Deterministic, Monte Carlo, and historical return series
  src/strategy/             Tax-minimizing withdrawal planner
  data/                     Tax tables, CPP/OAS parameters, historical returns, each with a SOURCES.md
  tests/                    Unit tests plus a golden projection test (tests/golden)

apps/web/                 React 19 + Vite app
  src/views/                One folder per tab: plan, projection, scenarios, compare, assumptions
  src/components/           Shared UI (dialogs, setup wizard, CPP/OAS guide, inputs)
  src/store/                Reducer, actions, provider, and the simulation Web Worker
  src/storage/              IndexedDB persistence, JSON import/export, schema validation, migrations
  src/domain/               Plan/scenario types, defaults, scenario merging, run fingerprinting
  src/data/samplePlan.ts    The plan a new workspace starts with

docs/
  assumptions.md            Every deliberate modeling simplification
  web-ui.md                 Detailed guide to the UI
  validation/               Cross-checks against official sources and review notes
  superpowers/              Design specs and implementation plans
```

## Run locally

Use Node **20.19+ on the 20.x line**, **22.13+ on the 22.x line**, or **24+**, with npm. Run commands from the repository root:

```sh
npm install
npm run dev -w apps/web
```

Open the local URL that Vite prints, normally `http://127.0.0.1:5173/retire-plan/`. A new workspace starts with the sample plan.

## Modifying it

### Common changes

- **Update tax parameters for a new year.** Edit `packages/engine/data/tax/ca-2026.json` (or add a new year's file and load it in `simulate.ts`). Record each figure's source in `data/tax/SOURCES.md`. Then update the expected values in `packages/engine/tests/tax/` and the golden test.
- **Update CPP/OAS/GIS amounts.** Edit `packages/engine/data/benefits/cpp-oas.json` and `data/benefits/SOURCES.md`.
- **Change modeling behavior.** Most yearly logic lives in `packages/engine/src/simulate.ts`, with helpers in `tax/`, `benefits/`, and `accounts/`. Add or adjust a test in `packages/engine/tests/`. If the change is a simplification, document it in `docs/assumptions.md`.
- **Add a plan field.** Add the type in `packages/engine/src/types.ts` and its validation in `validatePlan`. Add the UI in `apps/web/src/views/plan/sections/`. Then update the storage schema in `apps/web/src/storage/schema.ts`.
- **Change the saved file format.** Bump `SCHEMA_VERSION` in `apps/web/src/storage/schema.ts` and add a migration step in `storage/migrations.ts`, so older exports and saved workspaces still load. `DB_VERSION` in `storage/db.ts` is separate: bump it only when the IndexedDB store layout changes.
- **Add a tab.** Add the route in `apps/web/src/routes.tsx` and a folder under `apps/web/src/views/`.
- **Change the default plan.** Edit `apps/web/src/data/samplePlan.ts`.

### Ground rules

- The engine stays pure: no DOM, network, storage, or runtime dependencies. Anything browser-specific belongs in `apps/web`.
- Money leaves the engine rounded to whole cents.
- The golden test (`packages/engine/tests/golden`) pins a full projection. If your change moves its numbers on purpose, update the reference and explain why in the commit.

## Verify

Run these from the root:

```sh
npm run lint          # ESLint across both workspaces and tooling
npm run lint:fix      # Apply ESLint's automatic fixes
npm run format        # Prettier on tracked files
npm run format:check  # Check formatting
npm test              # Engine and web test suites (Vitest)
npm run typecheck     # Typecheck both workspaces
npm run build -w apps/web
```

Prettier skips the generated npm lockfile and the historical returns dataset. The Python historical data extractor is formatted separately with Ruff:

```sh
uvx ruff@0.17.6 format --isolated --check packages/engine/data/historical/extract-usa-returns.py
```

## Deployment

Every push to `master` (or a `release*` branch) runs `.github/workflows/deploy.yml`. The workflow runs lint, format check, typecheck, and tests, builds the app, and uploads `apps/web/dist` to GitHub Pages. Only the deploy job has Pages and OIDC permissions. Actions are pinned to commit SHAs, and Dependabot (`.github/dependabot.yml`) proposes updates weekly.

The app is served at `https://pages.gobbi.fyi/retire-plan/`. The custom domain `pages.gobbi.fyi` belongs to the user-site repository `lucavgobbi.github.io`, which serves this repository as a project site. This repository has no root landing page. The Vite `base` is `/retire-plan/` so built asset URLs match that path. If the path ever changes, update `base` in `apps/web/vite.config.ts`.

## Scope and assumptions

- **Province:** Ontario only. Federal and Ontario tax use 2026 parameters, indexed forward by documented assumptions.
- **Payroll:** optional employee CPP, CPP2, and EI deductions model one Ontario employer per year. They are off by default.
- **Not modeled:** spousal or couple planning, provinces other than Ontario.
- **Not yet built:** CSV/print/PDF exports, per-year overrides, and managing several plans in one workspace.

Read more: [Modeling assumptions](docs/assumptions.md) · [External cross-check and limitations](docs/validation/cross-check.md) · [CPP and OAS estimator cross-check](docs/validation/cpp-oas-estimator.md) · [Web UI guide](docs/web-ui.md)
