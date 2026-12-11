import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import type { RunOutcome } from "../../domain/run";
import type { SimulationRunner } from "../../store/simulationWorkerProtocol";
import type { Scenario, SimulationResult, YearResult } from "@retire-plan/engine";
import { StoreProvider, useRuns, useWorkspace } from "../../store/api";
import { DEFAULT_SCENARIO_BASE } from "../../domain/defaults";
import { makeRunOutPlan, makeSamplePlan, makeWorkspace } from "./testFixtures";
import { ProjectionTable, columns } from "./ProjectionTable";
import { YearDetailRow } from "./YearDetailRow";
import { fmtMoney, fmtMoneyDetail } from "./fmt";
import { ProjectionView } from "./ProjectionView";

const selectableColumnIds = () =>
  columns()
    .slice(1)
    .map((col) => col.id);
const selectableColumnCount = () => selectableColumnIds().length;

function renderView(
  workspace = makeWorkspace(),
  simulationRunner?: SimulationRunner,
  baseScenario = DEFAULT_SCENARIO_BASE,
) {
  return render(
    <StoreProvider initialWorkspace={workspace} initialBaseScenario={baseScenario} simulationRunner={simulationRunner}>
      <ProjectionView />
    </StoreProvider>,
  );
}

function selectProjectionTab(name: "Charts" | "Cashflow") {
  fireEvent.click(screen.getByRole("tab", { name }));
}

async function runProjectionToCashflow() {
  fireEvent.click(screen.getByRole("button", { name: "Run projection" }));
  fireEvent.click(await screen.findByRole("tab", { name: "Cashflow" }));
}

function runAnalysisDetails() {
  return screen.getByText("Run analysis").closest("details")!;
}

function openProjectionSettings(label: "Chart settings" | "Table settings") {
  fireEvent.click(screen.getByLabelText(label));
}

const emptyOutcome = { result: { years: [], summary: { success: true, finalNetWorth: 0 } } } as RunOutcome;

function makeWorkspaceWithScenario(): ReturnType<typeof makeWorkspace> {
  const workspace = makeWorkspace();
  workspace.scenarios.push({
    id: "scen-a",
    name: "Scenario A",
    basePlanId: "plan-test",
    simMode: "deterministic",
    overrides: {},
  });
  workspace.scenarios.push({
    id: "scen-b",
    name: "Scenario B",
    basePlanId: "plan-test",
    simMode: "deterministic",
    overrides: {},
  });
  return workspace;
}

function selectScenario(name: string) {
  fireEvent.change(screen.getByRole("combobox", { name: /scenario to run/i }), { target: { value: name } });
}

describe("ProjectionView scenario dropdown (user item 7)", () => {
  it("defaults to baseline: the run is stamped as the base scenario", async () => {
    renderView(makeWorkspaceWithScenario());
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    await waitFor(() => expect(document.querySelector(".run-stamp")).toBeTruthy());
    const stamp = document.querySelector(".run-stamp")!.textContent;
    expect(stamp).toContain("Base scenario");
    expect(stamp).toContain("(baseline)");
  });

  it("selecting a saved scenario runs THAT scenario and stamps its name", async () => {
    renderView(makeWorkspaceWithScenario());
    selectScenario("scen-a");
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    await waitFor(() => expect(document.querySelector(".run-stamp")).toBeTruthy());
    const stamp = document.querySelector(".run-stamp")!.textContent;
    expect(stamp).toContain("Scenario A");
    expect(stamp).not.toContain("Base scenario");
  });

  it("locks the dropdown for the whole run window; cancel means cancelling the running projection", async () => {
    let finish: (() => void) | undefined;
    const started: string[] = [];
    const simulationRunner: SimulationRunner = () => {
      started.push("run");
      return new Promise((resolve) => {
        finish = () => resolve(emptyOutcome);
      });
    };
    renderView(makeWorkspaceWithScenario(), simulationRunner);
    selectScenario("scen-a");
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    expect(screen.getByText("Projection running in the background…")).toBeTruthy();
    // Locked for the entire run window: no selection switch, no second run.
    expect((screen.getByRole("combobox", { name: /scenario to run/i }) as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /run projection/i }) as HTMLButtonElement).disabled).toBe(true);
    expect(started).toHaveLength(1);
    expect(document.querySelector(".run-stamp")).toBeNull();
    // Cancel targets the running projection; the late result is discarded.
    fireEvent.click(screen.getByRole("button", { name: /cancel projection/i }));
    expect(screen.getByText("Projection cancelled.")).toBeTruthy();
    finish?.();
    await waitFor(() =>
      expect((screen.getByRole("combobox", { name: /scenario to run/i }) as HTMLSelectElement).disabled).toBe(false),
    );
    expect(document.querySelector(".run-stamp")).toBeNull();
    expect(started).toHaveLength(1);
  });

  it("a completed baseline run is not displayed as the result of a newly selected scenario", async () => {
    renderView(makeWorkspaceWithScenario());
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    await waitFor(() => expect(document.querySelector(".run-stamp")).toBeTruthy());
    // Switch to Scenario B: the baseline run stays hidden — no stale wrong-scenario display.
    selectScenario("scen-b");
    expect(document.querySelector(".run-stamp")).toBeNull();
    expect(screen.getByText(/run the projection/i)).toBeTruthy();
    // Switching back re-shows the (still matching) baseline run.
    selectScenario("");
    expect(document.querySelector(".run-stamp")?.textContent).toContain("Base scenario");
  });

  it("falls back to baseline with BASE assumptions when the selected scenario is deleted while mounted", async () => {
    const workspace = makeWorkspace();
    workspace.scenarios.push({
      id: "scen-a",
      name: "Scenario A",
      basePlanId: "plan-test",
      simMode: "montecarlo",
      overrides: { retirementAge: 70 },
    });
    const received: Scenario[] = [];
    const simulationRunner: SimulationRunner = (_plan, scenario) => {
      received.push(scenario);
      return Promise.resolve(emptyOutcome);
    };
    let dispatchRef: ((action: Parameters<ReturnType<typeof useWorkspace>["dispatch"]>[0]) => void) | undefined;
    function DispatchProbe() {
      const ws = useWorkspace();
      dispatchRef = ws.dispatch;
      return null;
    }
    const view = render(
      <StoreProvider
        initialWorkspace={workspace}
        initialBaseScenario={DEFAULT_SCENARIO_BASE}
        simulationRunner={simulationRunner}
      >
        <DispatchProbe />
        <ProjectionView />
      </StoreProvider>,
    );
    selectScenario("scen-a");
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    await waitFor(() => expect(document.querySelector(".run-stamp")?.textContent).toContain("Scenario A"));
    // The run carried the scenario's actual assumptions, not the base's.
    expect(received).toHaveLength(1);
    expect(received[0]!.simMode).toBe("montecarlo");
    expect(received[0]!.retirementAge).toBe(70);

    // Delete the selected scenario while the view is mounted (same path as ScenarioList).
    act(() => {
      dispatchRef?.({ type: "scenario/remove", delta: workspace.scenarios[0]! });
    });
    // Selection falls back to BASE: the dropdown shows baseline and the Scenario A
    // run is filtered out (no wrong-scenario display).
    expect((screen.getByRole("combobox", { name: /scenario to run/i }) as HTMLSelectElement).value).toBe("");
    expect(document.querySelector(".run-stamp")).toBeNull();
    // Running again must dispatch the BASE scenario's assumptions.
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    await waitFor(() => expect(document.querySelector(".run-stamp")?.textContent).toContain("Base scenario"));
    expect(received).toHaveLength(2);
    expect(received[1]!.simMode).toBe(DEFAULT_SCENARIO_BASE.simMode);
    expect(received[1]!.retirementAge).toBe(DEFAULT_SCENARIO_BASE.retirementAge);
    // Restoring the SAME scenario id later must NOT auto-reselect (the stale
    // selection state was actually reset): the dropdown stays on baseline.
    act(() => {
      dispatchRef?.({ type: "scenario/add", delta: workspace.scenarios[0]! });
    });
    expect((screen.getByRole("combobox", { name: /scenario to run/i }) as HTMLSelectElement).value).toBe("");
    // Manual reselection after restore works and dispatches the scenario's assumptions.
    selectScenario("scen-a");
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    await waitFor(() => expect(document.querySelector(".run-stamp")?.textContent).toContain("Scenario A"));
    expect(received).toHaveLength(3);
    expect(received[2]!.simMode).toBe("montecarlo");
    expect(received[2]!.retirementAge).toBe(70);
    view.unmount();
  });

  it("falls back to baseline when a workspace import drops the selected scenario while mounted", async () => {
    const workspace = makeWorkspace();
    workspace.scenarios.push({
      id: "scen-a",
      name: "Scenario A",
      basePlanId: "plan-test",
      simMode: "montecarlo",
      overrides: { retirementAge: 70 },
    });
    const received: Scenario[] = [];
    const simulationRunner: SimulationRunner = (_plan, scenario) => {
      received.push(scenario);
      return Promise.resolve(emptyOutcome);
    };
    let dispatchRef: ((action: Parameters<ReturnType<typeof useWorkspace>["dispatch"]>[0]) => void) | undefined;
    function DispatchProbe() {
      const ws = useWorkspace();
      dispatchRef = ws.dispatch;
      return null;
    }
    const view = render(
      <StoreProvider
        initialWorkspace={workspace}
        initialBaseScenario={DEFAULT_SCENARIO_BASE}
        simulationRunner={simulationRunner}
      >
        <DispatchProbe />
        <ProjectionView />
      </StoreProvider>,
    );
    selectScenario("scen-a");
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    await waitFor(() => expect(document.querySelector(".run-stamp")?.textContent).toContain("Scenario A"));
    expect(received[0]!.simMode).toBe("montecarlo");

    // Import a workspace without Scenario A (different plan id, no scenarios).
    const imported = makeWorkspace();
    imported.meta = { id: "plan-imported", name: "Imported plan", updatedAt: "2026-02-01T00:00:00.000Z" };
    act(() => {
      dispatchRef?.({ type: "workspace/loaded", workspace: imported });
    });
    // Selection falls back to baseline and binds the imported plan's id: no stale
    // display, and Run dispatches the base scenario's assumptions.
    expect((screen.getByRole("combobox", { name: /scenario to run/i }) as HTMLSelectElement).value).toBe("");
    expect(document.querySelector(".run-stamp")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    await waitFor(() => expect(document.querySelector(".run-stamp")?.textContent).toContain("Base scenario"));
    expect(received).toHaveLength(2);
    expect(received[1]!.simMode).toBe(DEFAULT_SCENARIO_BASE.simMode);
    expect(received[1]!.retirementAge).toBe(DEFAULT_SCENARIO_BASE.retirementAge);
    view.unmount();
  });
});

describe("ProjectionView", () => {
  it("shows rolling-window outcomes and separates source years from household calendar years", async () => {
    const plan = makeSamplePlan();
    plan.profile.endAge = plan.profile.currentAge + 1;
    const base = { ...DEFAULT_SCENARIO_BASE, simMode: "historical" as const, historicalConfig: { startYear: 1872 } };
    renderView(makeWorkspace(plan), undefined, base);
    await runProjectionToCashflow();
    const summary = await screen.findByRole("complementary", { name: "Historical results" });
    expect(summary.textContent).toContain("148 complete rolling windows");
    expect(summary.textContent).toContain("1872 through 2019");
    const representativeSpan = Array.from(summary.querySelectorAll("dd")).at(-1)!.textContent!;
    const representativeStart = Number(representativeSpan.split("–")[0]);
    const yearRow = document.querySelector('[data-age="45"]')!;
    expect(yearRow.querySelectorAll("td")[1]?.textContent).toContain("2026");
    expect(yearRow.querySelectorAll("td")[1]?.textContent).toContain(`Return source: ${representativeStart}`);
    fireEvent.click(screen.getByRole("button", { name: /expand ages 45–46/i }));
    fireEvent.click(screen.getByRole("button", { name: "Show details for age 45" }));
    const warnings = document.querySelector('[data-detail-for="45"] [aria-label="Warnings"]')!;
    expect(warnings.textContent).toContain(
      `Household calendar year 2026 uses historical return source year ${representativeStart}`,
    );
  });

  it("shows a failure banner for a funded run that ends with negative net worth", async () => {
    const outcome = {
      result: { years: [], summary: { success: false, finalNetWorth: -1234 } },
    } as unknown as RunOutcome;
    renderView(makeWorkspace(), () => Promise.resolve(outcome));
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    await waitFor(() => expect(document.querySelector(".fail-banner")).toBeTruthy());
    expect(document.querySelector(".fail-banner")!.textContent).toMatch(/negative net worth/i);
    expect(document.querySelector(".fail-banner")!.textContent).not.toMatch(/fails at age/i);
  });

  it("shows busy and cancel state, and ignores a late result after cancellation", async () => {
    let finish: (() => void) | undefined;
    const simulationRunner: SimulationRunner = () =>
      new Promise((resolve) => {
        finish = () => resolve(emptyOutcome);
      });
    renderView(makeWorkspace(), simulationRunner);
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    expect(screen.getByText("Projection running in the background…")).toBeTruthy();
    expect((screen.getByRole("button", { name: /run projection/i }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /cancel projection/i }));
    expect(screen.getByText("Projection cancelled.")).toBeTruthy();
    finish?.();
    await waitFor(() => expect(document.querySelector(".run-stamp")).toBeNull());
  });

  it("prompts to run before any projection exists, and runs on demand", async () => {
    renderView();
    expect(screen.getByText(/run the projection to see charts/i)).toBeTruthy();
    expect(screen.queryByRole("tablist", { name: "Projection view" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Year-by-year results" })).toBeNull();
    await runProjectionToCashflow();
    await waitFor(() => expect(document.querySelectorAll(".decade-row")).toHaveLength(6));
    // Results begin as six consecutive decade summaries (the final group is partial).
    expect(document.querySelectorAll(".decade-row")).toHaveLength(6);
    expect(document.querySelectorAll(".yearly-row[data-group-collapsed='true']")).toHaveLength(56);
    expect(screen.getByRole("button", { name: /expand ages 95–100/i })).toBeTruthy();
    expect(document.querySelector(".run-stamp")?.textContent).toContain("Results for Base scenario");
    const results = screen.getByRole("region", { name: "Year-by-year projection results" });
    expect(results.id).toBe("projection-year-table");
    expect(results.querySelectorAll("thead > tr")).toHaveLength(2);
    expect(results.querySelectorAll('thead th[scope="col"]')).toHaveLength(47);
    expect(
      Array.from(results.querySelectorAll("thead tr:last-child th")).filter((cell) => cell.textContent === "Expenses"),
    ).toHaveLength(1);
    expect(results.querySelector('thead tr:first-child th[rowspan="2"]')?.textContent).toBe("Audit");
    results.focus();
    expect(document.activeElement).toBe(results);
  });

  it("shows accessible chevrons for decade and year disclosure controls", async () => {
    renderView();
    await runProjectionToCashflow();
    await waitFor(() => expect(document.querySelectorAll(".decade-row")).toHaveLength(6));

    const decadeToggle = screen.getByRole("button", { name: "Expand Ages 45–54" });
    expect(decadeToggle.getAttribute("aria-expanded")).toBe("false");
    expect(decadeToggle.getAttribute("aria-controls")).toContain("projection-year-45");
    expect(decadeToggle.querySelector(".icon-button-glyph svg")).toBeTruthy();
    decadeToggle.focus();
    expect(document.activeElement).toBe(decadeToggle);
    fireEvent.click(within(decadeToggle).getByText("Ages 45–54"));

    const yearToggle = screen.getByRole("button", { name: "Show details for age 45" });
    expect(yearToggle.getAttribute("aria-expanded")).toBe("false");
    expect(yearToggle.getAttribute("aria-controls")).toBe("projection-year-detail-45");
    expect(yearToggle.querySelector(".icon-button-glyph svg")).toBeTruthy();
    fireEvent.click(within(yearToggle).getByText("45"));
    expect(screen.getByRole("button", { name: "Hide details for age 45" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("renders one row per year with derived calendar year and net worth", async () => {
    renderView();
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    // First year: age 45, calendar year derived from birthYear 1981 + 45 = 2026.
    await waitFor(() => expect(document.querySelector('[data-age="45"]')).toBeTruthy());
    expect(document.querySelector(".decade-row")?.textContent).toContain("2026–2035");
    expect(document.querySelector(".decade-row")?.textContent).toContain("$"); // summary money columns render
    // Run-out plan sanity never leaks NaN:
    expect(document.body.textContent).not.toContain("NaN");
  });

  it("run-out plan: fail banner appears, rows still render, no NaN anywhere", async () => {
    renderView(makeWorkspace(makeRunOutPlan()));
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    await waitFor(() => expect(document.querySelector(".fail-banner")).toBeTruthy());
    const banner = document.querySelector(".fail-banner")!;
    const jump = screen.getByRole("button", { name: "Jump to failing year" });
    expect(banner.textContent).toMatch(/fails at age \d+/i);
    expect(banner.textContent).toMatch(/worst shortfall/i);
    // Rows continue rendering after the failure age.
    expect(document.querySelectorAll(".decade-row")).toHaveLength(6);
    expect(document.body.textContent).not.toContain("NaN");
    const failingRow = document.querySelector('[data-failed="true"]') as HTMLElement;
    const disclosure = failingRow.querySelector<HTMLButtonElement>(".year-detail-toggle")!;
    const scroll = vi.fn(() => {
      expect(failingRow.closest("[hidden]")).toBeNull();
      expect(screen.getByRole("tab", { name: "Cashflow", selected: true })).toBeTruthy();
      expect(document.activeElement).toBe(disclosure);
    });
    failingRow.scrollIntoView = scroll;
    expect(screen.getByRole("tab", { name: "Charts", selected: true })).toBeTruthy();
    expect(scroll).not.toHaveBeenCalled();
    jump.focus();
    fireEvent.click(jump);
    expect(screen.getByRole("button", { name: /collapse ages 45–54/i }).getAttribute("aria-expanded")).toBe("true");
    await waitFor(() => expect(scroll).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: /collapse ages 45–54/i }));
    jump.focus();
    fireEvent.click(jump);
    expect(screen.getByRole("button", { name: /collapse ages 45–54/i }).getAttribute("aria-expanded")).toBe("true");
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(2));
  });

  it("expanding a year shows its events and warnings audit trail", async () => {
    renderView(makeWorkspace(makeRunOutPlan()));
    await runProjectionToCashflow();
    await screen.findByRole("button", { name: /expand ages 45–54/i });
    fireEvent.click(screen.getByRole("button", { name: /expand ages 45–54/i }));
    fireEvent.click(screen.getByRole("button", { name: "Show details for age 47" }));
    const detail = document.querySelector('[data-detail-for="47"]');
    expect(detail).toBeTruthy();
    // The run-out plan produces shortfall warnings in the audit trail.
    expect(detail!.textContent!.length).toBeGreaterThan(0);
    expect(detail!.querySelector('[aria-label="Savings flows"] h4')?.textContent).toBe("Savings flows");
    expect(detail!.querySelector('[aria-label="Net worth breakdown"] h4')?.textContent).toBe("Net worth breakdown");
    const expenses = detail!.querySelector('[aria-label="Expenses"]');
    expect(expenses?.textContent).toContain("Spending");
    expect(expenses?.textContent).toContain("Modelled annual total");
  });

  it("shows the actual RRIF minimum and allocated surplus as informational detail", async () => {
    const plan = makeSamplePlan();
    plan.profile.currentAge = 72;
    plan.profile.endAge = 72;
    plan.accounts = [
      { id: "rrsp", type: "rrsp", balance: 1_000_000, assetMix: { equity: 0, bond: 0, cash: 1 } },
      { id: "tfsa", type: "tfsa", balance: 0, assetMix: { equity: 0, bond: 0, cash: 1 } },
      { id: "nonreg", type: "nonreg", balance: 0, assetMix: { equity: 0, bond: 0, cash: 1 } },
    ];
    plan.incomes = [];
    plan.expenses = [{ id: "life", name: "Life", annualAmount: 12_000, startAge: 72, inflationRate: 0 }];
    plan.savingsPolicy = [
      { id: "tfsa", priority: 1, target: "tfsa", perYearCap: 7_000 },
      { id: "nonreg", priority: 2, target: "nonreg" },
    ];
    renderView(makeWorkspace(plan));
    await runProjectionToCashflow();
    await waitFor(() => expect(document.querySelector('[data-age="72"]')).toBeTruthy());
    const yearRow = document.querySelector('[data-age="72"]');
    expect(yearRow).toBeTruthy();
    const group = yearRow!.closest("tbody")!.querySelector('[data-group-start-age="65"]');
    expect(group).toBeTruthy();
    fireEvent.click(group!.querySelector("button")!);
    fireEvent.click(screen.getByRole("button", { name: "Show details for age 72" }));

    const detail = document.querySelector('[data-detail-for="72"]')!;
    const warnings = detail.querySelector('[aria-label="Warnings"]')!;
    expect(warnings.textContent).toContain("Required RRIF minimum:");
    expect(warnings.textContent).toContain("This draw is required even when spending needs are lower.");
    expect(warnings.textContent).toContain(
      "After spending, tax, and scheduled mortgage payments, surplus cash was reinvested:",
    );
    expect(warnings.textContent).toContain("TFSA $7,000.00");
    expect(warnings.textContent).toContain("non-registered");
    expect(warnings.textContent).toContain("This year had no employment income.");
    expect(warnings.querySelectorAll("li")).toHaveLength(0);
  });

  it("disables the run when the plan is invalid (engine must not be invoked)", async () => {
    const broken = makeWorkspace();
    broken.plan.profile.endAge = 10; // validatePlan errors
    renderView(broken);
    const button = screen.getByRole("button", { name: /run projection/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText(/fix \d+ plan validation error/i)).toBeTruthy();
  });
});

describe("Projection subtabs", () => {
  it("uses roving focus, wraps the arrow keys, and exposes only the selected panel", async () => {
    renderView();
    fireEvent.click(screen.getByRole("button", { name: "Run projection" }));
    const charts = await screen.findByRole("tab", { name: "Charts" });
    const cashflow = screen.getByRole("tab", { name: "Cashflow" });
    expect(screen.getByRole("tabpanel", { name: "Charts" }).id).toBe(charts.getAttribute("aria-controls"));
    expect(screen.queryByRole("tabpanel", { name: "Cashflow" })).toBeNull();
    expect(cashflow.tabIndex).toBe(-1);
    charts.focus();
    for (const [from, key, to] of [
      [charts, "ArrowLeft", cashflow],
      [cashflow, "ArrowLeft", charts],
      [charts, "ArrowRight", cashflow],
      [cashflow, "ArrowRight", charts],
      [charts, "End", cashflow],
      [cashflow, "Home", charts],
    ] as const) {
      fireEvent.keyDown(from, { key });
      expect(document.activeElement).toBe(to);
      expect(to.getAttribute("aria-selected")).toBe("true");
      expect(to.tabIndex).toBe(0);
      expect(from.tabIndex).toBe(-1);
    }
  });

  it("keeps the Sankey period independent of table rows, expansion, scroll and columns", async () => {
    const plan = makeSamplePlan();
    plan.profile.endAge = 56;
    renderView(makeWorkspace(plan));
    fireEvent.click(screen.getByRole("button", { name: "Run projection" }));
    await screen.findByRole("figure", { name: "Net worth chart" });
    expect(screen.queryByRole("table")).toBeNull();
    selectProjectionTab("Cashflow");
    const table = screen.getByRole("region", { name: "Year-by-year projection results" });
    const diagram = screen.getByRole("region", { name: "Cashflow diagram" });
    const start = within(diagram).getByRole<HTMLInputElement>("slider", { name: "Beginning year" });
    const end = within(diagram).getByRole<HTMLInputElement>("slider", { name: "End year" });
    const years = () => [start, end].map((slider) => slider.getAttribute("aria-valuetext"));
    expect(years()).toEqual(["2026", "2037"]);
    fireEvent.click(within(table).getByRole("button", { name: /expand ages 45–54/i }));
    fireEvent.click(within(table).getByRole("button", { name: "Show details for age 45" }));
    openProjectionSettings("Table settings");
    expect(screen.queryByRole("checkbox", { name: "Tax by component" })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Interest" }));
    expect(years()).toEqual(["2026", "2037"]);

    fireEvent.change(start, { target: { value: "6" } });
    fireEvent.change(end, { target: { value: "6" } });
    expect(within(diagram).getByText("2032 · CAD")).toBeTruthy();
    expect(table.querySelectorAll(".yearly-row")).toHaveLength(12);
    expect(within(table).getByRole("button", { name: "Hide details for age 45" })).toBeTruthy();
    const showAccounts = within(diagram).getByRole<HTMLInputElement>("checkbox", { name: "Show accounts" });
    fireEvent.click(showAccounts);
    expect(showAccounts.checked).toBe(true);
    expect(years()).toEqual(["2032", "2032"]);
    expect(within(table).getByRole("button", { name: "Hide details for age 45" })).toBeTruthy();
    expect(within(table).queryByRole("columnheader", { name: "Interest" })).toBeNull();
    table.scrollLeft = 120;
    table.scrollTop = 40;

    selectProjectionTab("Charts");
    expect(screen.queryByRole("region", { name: "Cashflow diagram" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Interest" })).toBeNull();
    expect(screen.getByRole("figure", { name: "Net worth chart" })).toBeTruthy();
    selectProjectionTab("Cashflow");
    expect(screen.getByRole("region", { name: "Year-by-year projection results" })).toBe(table);
    expect([table.scrollLeft, table.scrollTop]).toEqual([120, 40]);
    expect(years()).toEqual(["2032", "2032"]);
    expect(within(table).getByRole("button", { name: "Hide details for age 45" })).toBeTruthy();
    expect(within(table).queryByRole("columnheader", { name: "Interest" })).toBeNull();
  });

  it("clamps the displayed range to the run without overwriting the saved preference", async () => {
    const workspace = makeWorkspace();
    workspace.plan.profile.endAge = 46;
    workspace.projectionActiveTab = "cashflow";
    workspace.projectionSankeyRange = { startYear: 2020, endYear: 2050 };
    function SavedRange() {
      return (
        <output data-testid="saved-range">{JSON.stringify(useWorkspace().workspace.projectionSankeyRange)}</output>
      );
    }
    render(
      <StoreProvider initialWorkspace={workspace}>
        <ProjectionView />
        <SavedRange />
      </StoreProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run projection" }));
    const start = await screen.findByRole<HTMLInputElement>("slider", { name: "Beginning year" });
    const end = screen.getByRole<HTMLInputElement>("slider", { name: "End year" });
    expect([start, end].map((slider) => slider.getAttribute("aria-valuetext"))).toEqual(["2026", "2027"]);
    expect(JSON.parse(screen.getByTestId("saved-range").textContent!)).toEqual({ startYear: 2020, endYear: 2050 });
  });
});

function HiddenColumnsProbe() {
  const { workspace } = useWorkspace();
  return (
    <>
      <output data-testid="hidden-columns-state">{JSON.stringify(workspace.hiddenProjectionColumns ?? null)}</output>
      <output data-testid="hidden-charts-state">{JSON.stringify(workspace.hiddenProjectionCharts ?? null)}</output>
      <output data-testid="projection-scenario-state">{JSON.stringify(workspace.projectionScenarioId ?? null)}</output>
      <output data-testid="run-summary-collapsed-state">
        {JSON.stringify(workspace.projectionRunSummaryCollapsed ?? null)}
      </output>
    </>
  );
}

describe("projection table column selector", () => {
  it("restores persisted hidden columns on load: an entire hidden group drops its header, member headers and body cells; pinned columns stay", async () => {
    const ws = makeWorkspace();
    ws.hiddenProjectionColumns = [
      "income.employment",
      "income.cpp",
      "income.oas",
      "income.gis",
      "income.other",
      "income.taxRefund",
      "income.total",
      "stale.column",
    ];
    render(
      <StoreProvider initialWorkspace={ws} initialBaseScenario={DEFAULT_SCENARIO_BASE}>
        <ProjectionView />
      </StoreProvider>,
    );
    await runProjectionToCashflow();
    await waitFor(() => expect(document.querySelector(".projection-table")).toBeTruthy());
    // The whole Income group (members AND its total) is hidden → its group header
    // and member headers vanish; a stale id from an older version is ignored
    // without breaking anything.
    expect(screen.queryByRole("columnheader", { name: "Income" })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Employment" })).toBeNull();
    expect(screen.getByRole("columnheader", { name: "Tax" })).toBeTruthy();
    // Pinned Age/calendar-year and the Audit column always remain.
    expect(screen.getByRole("columnheader", { name: "Household calendar year" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Audit" })).toBeTruthy();
    // Every decade summary row drops exactly the seven hidden cells (47 → 40 each).
    const decadeRows = document.querySelectorAll(".projection-table tbody tr.decade-row");
    expect(decadeRows.length).toBeGreaterThan(0);
    for (const row of decadeRows) expect(row.querySelectorAll("td").length).toBe(40);
  });

  it("picker toggles persist in workspace state across re-renders; the bulk checkbox restores the default", async () => {
    render(
      <StoreProvider initialWorkspace={makeWorkspace()} initialBaseScenario={DEFAULT_SCENARIO_BASE}>
        <ProjectionView />
        <HiddenColumnsProbe />
      </StoreProvider>,
    );
    await runProjectionToCashflow();
    await waitFor(() => expect(document.querySelector(".projection-table")).toBeTruthy());
    // Default (no stored preference): every column visible, nothing persisted.
    expect(screen.getByRole("columnheader", { name: "Interest" })).toBeTruthy();
    expect(JSON.parse(screen.getByTestId("hidden-columns-state").textContent ?? "null")).toBeNull();

    openProjectionSettings("Table settings");
    fireEvent.click(screen.getByRole("checkbox", { name: "Interest" }));
    expect(screen.queryByRole("columnheader", { name: "Interest" })).toBeNull();
    expect(JSON.parse(screen.getByTestId("hidden-columns-state").textContent ?? "null")).toEqual(["cash.interest"]);

    // The bulk "Select all columns" checkbox restores every column (checked state
    // selects all; there is no separate "Show everything" reset button).
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all columns" }));
    expect(screen.getByRole("columnheader", { name: "Interest" })).toBeTruthy();
    expect(JSON.parse(screen.getByTestId("hidden-columns-state").textContent ?? "null")).toBeNull();
  });

  it("payroll column toggles persist under the existing hidden-columns architecture", async () => {
    const { container } = render(
      <StoreProvider initialWorkspace={makeWorkspace()} initialBaseScenario={DEFAULT_SCENARIO_BASE}>
        <ProjectionView />
        <HiddenColumnsProbe />
      </StoreProvider>,
    );
    await runProjectionToCashflow();
    await waitFor(() => expect(document.querySelector(".projection-table")).toBeTruthy());
    expect(screen.getByRole("columnheader", { name: "CPP base" })).toBeTruthy();
    openProjectionSettings("Table settings");
    fireEvent.click(screen.getByRole("checkbox", { name: "CPP base" }));
    expect(screen.queryByRole("columnheader", { name: "CPP base" })).toBeNull();
    // Other Payroll members (and the group total, matched via its note id since
    // total headers carry a hidden note in their accessible name) stay visible.
    expect(container.querySelector('th[aria-describedby="col-note-payroll.total"]')).toBeTruthy();
    expect(JSON.parse(screen.getByTestId("hidden-columns-state").textContent ?? "null")).toEqual(["payroll.cppBase"]);
  });

  it("Chart settings exposes only chart visibility and defaults to all applicable charts visible", async () => {
    render(
      <StoreProvider initialWorkspace={makeWorkspace()} initialBaseScenario={DEFAULT_SCENARIO_BASE}>
        <ProjectionView />
        <HiddenColumnsProbe />
      </StoreProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    await waitFor(() => expect(document.querySelector(".projection-table")).toBeTruthy());
    // Default: all ten dashboard charts visible (deterministic run: the two MC
    // charts don't apply and are omitted), nothing persisted.
    expect(screen.getAllByRole("figure").length).toBe(10);
    expect(JSON.parse(screen.getByTestId("hidden-columns-state").textContent ?? "null")).toBeNull();

    openProjectionSettings("Chart settings");
    expect(document.querySelector(".projection-chart-settings")!.hasAttribute("open")).toBe(true);
    expect(screen.queryByRole("checkbox", { name: "Interest" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Select all columns" })).toBeNull();
    expect(screen.getByRole("checkbox", { name: "Tax by component" })).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox", { name: "Tax by component" }));
    expect(screen.queryByRole("figure", { name: "Tax by component chart" })).toBeNull();
    expect(screen.getAllByRole("figure").length).toBe(9);
    expect(JSON.parse(screen.getByTestId("hidden-charts-state").textContent ?? "null")).toEqual(["tax"]);

    // The chart's own checkbox restores it (no separate "Show everything" reset);
    // an empty list is the persisted all-visible state (absent or empty = all).
    fireEvent.click(screen.getByRole("checkbox", { name: "Tax by component" }));
    expect(screen.getByRole("figure", { name: "Tax by component chart" })).toBeTruthy();
    expect(JSON.parse(screen.getByTestId("hidden-charts-state").textContent ?? "null")).toEqual([]);
    // Chart preferences are independent of column preferences: hiding/restoring a
    // chart above never touched the (still default) column state.
    expect(JSON.parse(screen.getByTestId("hidden-columns-state").textContent ?? "null")).toBeNull();
    // The old "Show everything" reset button is gone — chart checkboxes restore
    // themselves, and the column bulk checkbox handles columns.
    expect(screen.queryByRole("button", { name: "Show everything" })).toBeNull();
  });

  it("restores persisted hidden charts on load; stale chart ids are ignored", async () => {
    const ws = makeWorkspace();
    ws.hiddenProjectionCharts = ["income-spend", "stale.chart"];
    render(
      <StoreProvider initialWorkspace={ws} initialBaseScenario={DEFAULT_SCENARIO_BASE}>
        <ProjectionView />
      </StoreProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    await waitFor(() => expect(document.querySelector(".projection-table")).toBeTruthy());
    expect(screen.getAllByRole("figure").length).toBe(9);
    expect(screen.queryByRole("figure", { name: "Income versus spending chart" })).toBeNull();
    expect(screen.getByRole("figure", { name: "Tax by component chart" })).toBeTruthy();
  });
});

describe("projection table group totals", () => {
  // Custom two-year fixture with KNOWN flows + debt: the decade row must SUM the
  // two years for flow totals, take the period END for stock totals, and keep
  // totals correct even when member columns are hidden (full-group computation,
  // not a re-sum of whatever members happen to be visible).
  const tax = (total: number, fed: number) => ({
    federal: fed,
    provincial: total - fed - 6,
    surtax: 2,
    oasClawback: 4,
    total,
    marginalRate: 0.2,
  });
  const balances = (tfsa: number, debt: number) => ({
    tfsa,
    rrsp: 200,
    nonreg: 50,
    cash: 75,
    home: 400,
    otherAssets: 45,
    debt,
  });
  const makeYear = (
    age: number,
    opts: {
      income?: Partial<{ employment: number; cpp: number; oas: number; gis: number; other: number }>;
      cashInterest?: number;
      taxTotal?: number;
      fed?: number;
      payroll?: Partial<{
        cppBase: number;
        cppAdditional: number;
        cpp2: number;
        ei: number;
        total: number;
        enhancedCppDeduction: number;
        eiRefund: number;
      }>;
      withdrawals?: Partial<{ tfsa: number; rrsp: number; nonreg: number; cash: number }>;
      contributions?: Partial<{ tfsa: number; rrsp: number; nonreg: number; cash: number }>;
      balances?: { tfsa: number; debt: number };
      netWorth?: number;
    },
  ): YearResult => ({
    age,
    income: {
      employment: opts.income?.employment ?? 0,
      cpp: opts.income?.cpp ?? 20,
      oas: opts.income?.oas ?? 10,
      gis: opts.income?.gis ?? 5,
      other: opts.income?.other ?? 15,
    },
    cashInterest: opts.cashInterest,
    taxableIncome: 0,
    ...(opts.payroll
      ? {
          payroll: {
            cppBase: 0,
            cppAdditional: 0,
            cpp2: 0,
            ei: 0,
            total: 0,
            enhancedCppDeduction: 0,
            eiRefund: 0,
            ...opts.payroll,
          },
        }
      : {}),
    tax: tax(opts.taxTotal ?? 15, opts.fed ?? 7),
    withdrawals: {
      tfsa: opts.withdrawals?.tfsa ?? 10,
      rrsp: opts.withdrawals?.rrsp ?? 20,
      nonreg: opts.withdrawals?.nonreg ?? 30,
      cash: opts.withdrawals?.cash ?? 40,
    },
    contributions: {
      tfsa: opts.contributions?.tfsa ?? 1,
      rrsp: opts.contributions?.rrsp ?? 2,
      nonreg: opts.contributions?.nonreg ?? 3,
      cash: opts.contributions?.cash ?? 4,
    },
    savings: { tfsa: 0, rrsp: 0, nonreg: 0, mortgage: 0 },
    expenses: 0,
    shortfall: 0,
    balances: opts.balances ? balances(opts.balances.tfsa, opts.balances.debt) : balances(100, 120),
    netWorth: opts.netWorth ?? 750,
    tfsaRoom: 0,
    rrspRoom: 0,
    events: [],
    warnings: [],
  });

  // Year 60: income parts 100/20/10/5/15 (total 150), payroll withheld 53,
  // interest 4, tax total 15 (components sum 13 — the engine total is
  // authoritative), withdrawals 100, contributions 10, assets 870 (debt 120
  // excluded), netWorth 750.
  // Year 61: income employment 200 (total 250), payroll withheld 57, interest 6,
  // tax total 25 (components 20), withdrawals 125, contributions 14, assets 880
  // (debt 110), netWorth 770.
  const years = [
    makeYear(60, {
      income: { employment: 100 },
      cashInterest: 4,
      balances: { tfsa: 100, debt: 120 },
      netWorth: 750,
      payroll: { cppBase: 30, cppAdditional: 5, cpp2: 8, ei: 10, total: 53, enhancedCppDeduction: 13, eiRefund: 0 },
    }),
    makeYear(61, {
      income: { employment: 200 },
      cashInterest: 6,
      taxTotal: 25,
      fed: 10,
      payroll: { cppBase: 40, cppAdditional: 6, cpp2: 0, ei: 11, total: 57, enhancedCppDeduction: 6, eiRefund: 11 },
      withdrawals: { tfsa: 20, rrsp: 25, nonreg: 35, cash: 45 },
      contributions: { tfsa: 2, rrsp: 3, nonreg: 4, cash: 5 },
      balances: { tfsa: 110, debt: 110 },
      netWorth: 770,
    }),
  ];
  const result = { years, summary: { success: true, finalNetWorth: 770 } } as unknown as SimulationResult;

  function renderTable(hiddenColumnIds?: ReadonlySet<string>) {
    return render(<ProjectionTable result={result} birthYear={1980} hiddenColumnIds={hiddenColumnIds} />);
  }

  it("decade row: flow totals sum both years; stock totals take the endpoint; tax total is authoritative; debt is excluded", () => {
    const { container } = renderTable();
    const decade = container.querySelector(".decade-row")!;
    const totals = Array.from(decade.querySelectorAll("td[data-total]"));
    expect(totals.map((td) => td.textContent)).toEqual([
      fmtMoney(150 + 250), // Total income (income parts only — cash interest NOT included)
      fmtMoney(53 + 57), // Total withheld (gross payroll withholding, components summed)
      fmtMoney(4 + 6), // Total interest (cash-account interest, not a balance)
      fmtMoney(15 + 25), // Tax total: engine total, NOT the component sum (33)
      fmtMoney(100 + 125), // Total withdrawn
      fmtMoney(10 + 14), // Total contributed
      fmtMoney(880), // Total assets: ENDPOINT of year 61, not the sum 1750, debt excluded
    ]);
    // Standalone engine Net worth keeps its meaning (endpoint 770 = 880 − 110).
    const netWorthIndex = Array.from(container.querySelectorAll("thead tr:last-child th")).findIndex(
      (th) => th.getAttribute("aria-describedby") === "col-note-netWorth",
    );
    expect(decade.children[netWorthIndex]!.textContent).toBe(fmtMoney(770));
  });

  it("totals cover the FULL group even when every member column is hidden", () => {
    const hidden = new Set([
      "income.employment",
      "income.cpp",
      "income.oas",
      "income.gis",
      "income.other",
      "income.taxRefund",
      "withdrawals.tfsa",
      "withdrawals.rrsp",
      "withdrawals.nonreg",
      "withdrawals.cash",
      "contributions.tfsa",
      "contributions.rrsp",
      "contributions.nonreg",
      "contributions.cash",
    ]);
    const { container } = renderTable(hidden);
    const decade = container.querySelector(".decade-row")!;
    const totals = Array.from(decade.querySelectorAll("td[data-total]"));
    expect(totals.map((td) => td.textContent)).toEqual([
      fmtMoney(400),
      fmtMoney(110),
      fmtMoney(10),
      fmtMoney(40),
      fmtMoney(225),
      fmtMoney(24),
      fmtMoney(880),
    ]);
    // Member headers are really gone; the total headers remain.
    expect(container.querySelector('thead th[aria-describedby="col-note-income.total"]')).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Employment" })).toBeNull();
  });

  it("total headers keep a short accessible name and expose composition via described-by", () => {
    const { container } = renderTable();
    const th = container.querySelector('thead th[aria-describedby="col-note-balances.total"]')!;
    expect(th.textContent).toContain("Total assets");
    expect(document.getElementById("col-note-balances.total")!.textContent).toContain("debt is not included");
  });

  it("renders the Payroll group after Income with component columns and the total last", () => {
    const { container } = renderTable();
    // Total headers carry a visually hidden note span, so header text is matched
    // by prefix (the note follows the label inside the same th).
    const ths = Array.from(container.querySelectorAll("thead tr:last-child th")).map(
      (th) => th.childNodes[0]?.textContent ?? "",
    );
    const payrollLabels = ["CPP base", "CPP additional", "CPP2", "EI", "Total withheld"];
    expect(ths.filter((text) => payrollLabels.includes(text))).toEqual([
      "CPP base",
      "CPP additional",
      "CPP2",
      "EI",
      "Total withheld",
    ]);
    // The group sits between Income and the Cash accounts' Interest column.
    expect(ths.indexOf("CPP base")).toBeGreaterThan(ths.indexOf("Employment"));
    expect(ths.indexOf("Total withheld")).toBeLessThan(ths.indexOf("Interest"));
    // Withholding note separates gross withholding from the annual cash cost.
    expect(document.getElementById("col-note-payroll.total")!.textContent).toContain("minus the EI refund");
    const cellOf = (row: Element, label: string) => row.querySelectorAll("td")[ths.indexOf(label)]!.textContent;
    const year60 = container.querySelector('tr[data-age="60"]')!;
    expect(cellOf(year60, "CPP base")).toBe(fmtMoney(30));
    expect(cellOf(year60, "CPP additional")).toBe(fmtMoney(5));
    expect(cellOf(year60, "CPP2")).toBe(fmtMoney(8));
    expect(cellOf(year60, "EI")).toBe(fmtMoney(10));
    // Total withheld is gross withholding — the EI refund does not reduce the shown column.
    expect(cellOf(year60, "Total withheld")).toBe(fmtMoney(53));
  });

  it("legacy results without a payroll block render the payroll columns as zero", () => {
    const legacy = {
      years: [makeYear(60, { income: { employment: 100 } })],
      summary: { success: true, finalNetWorth: 750 },
    } as unknown as SimulationResult;
    render(<ProjectionTable result={legacy} birthYear={1980} />);
    const yearRow = document.querySelector('tr[data-age="60"]')!;
    expect(yearRow.textContent).toContain(fmtMoney(0));
    // Every payroll column is still selectable (picker stays consistent across runs).
    expect(selectableColumnIds()).toContain("payroll.cppBase");
  });
});

describe("bulk table-column toggle (native Select all columns checkbox)", () => {
  function openGear() {
    // Native closed <details> hides its controls from users — open the gear
    // BEFORE querying the bulk checkbox (real browser behavior).
    selectProjectionTab("Cashflow");
    openProjectionSettings("Table settings");
  }
  function clickBulk() {
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all columns" }));
  }

  it("Unselect all hides every selectable column but keeps pinned Age/year and Audit; Select all restores", async () => {
    render(
      <StoreProvider initialWorkspace={makeWorkspace()} initialBaseScenario={DEFAULT_SCENARIO_BASE}>
        <ProjectionView />
        <HiddenColumnsProbe />
      </StoreProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    await waitFor(() => expect(document.querySelector(".projection-table")).toBeTruthy());
    openGear();
    // All selectable columns visible: checkbox is checked, count says N of N shown.
    const bulk = screen.getByRole("checkbox", { name: "Select all columns" }) as HTMLInputElement;
    expect(bulk.checked).toBe(true);
    expect(bulk.indeterminate).toBe(false);
    expect(document.querySelector(".bulk-columns-count")!.textContent).toBe(
      `(${selectableColumnCount()} of ${selectableColumnCount()} shown)`,
    );

    clickBulk();
    // Every selectable id is hidden; pinned calendar-year, Age and Audit remain.
    expect(JSON.parse(screen.getByTestId("hidden-columns-state").textContent ?? "null")).toEqual(selectableColumnIds());
    expect(screen.queryByRole("columnheader", { name: "Interest" })).toBeNull();
    expect(screen.getByRole("columnheader", { name: "Age" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Household calendar year" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Audit" })).toBeTruthy();
    // None visible: checkbox is unchecked (not mixed).
    const empty = screen.getByRole("checkbox", { name: "Select all columns" }) as HTMLInputElement;
    expect(empty.checked).toBe(false);
    expect(empty.indeterminate).toBe(false);

    clickBulk();
    expect(JSON.parse(screen.getByTestId("hidden-columns-state").textContent ?? "null")).toBeNull();
    expect(screen.getByRole("columnheader", { name: "Interest" })).toBeTruthy();
  });

  it("partial state: the checkbox is DOM-indeterminate (native mixed), selects all on click and clears the partial hidden set", async () => {
    render(
      <StoreProvider initialWorkspace={makeWorkspace()} initialBaseScenario={DEFAULT_SCENARIO_BASE}>
        <ProjectionView />
        <HiddenColumnsProbe />
      </StoreProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    await waitFor(() => expect(document.querySelector(".projection-table")).toBeTruthy());
    openGear();
    fireEvent.click(screen.getByRole("checkbox", { name: "Interest" }));
    expect(JSON.parse(screen.getByTestId("hidden-columns-state").textContent ?? "null")).toEqual(["cash.interest"]);
    // One of many hidden → unchecked with native indeterminate ("mixed" to AT).
    const mixed = screen.getByRole("checkbox", { name: "Select all columns" }) as HTMLInputElement;
    expect(mixed.checked).toBe(false);
    expect(mixed.indeterminate).toBe(true);
    expect(document.querySelector(".bulk-columns-count")!.textContent).toBe(
      `(${selectableColumnCount() - 1} of ${selectableColumnCount()} shown)`,
    );
    clickBulk();
    expect(JSON.parse(screen.getByTestId("hidden-columns-state").textContent ?? "null")).toBeNull();
    expect((screen.getByRole("checkbox", { name: "Select all columns" }) as HTMLInputElement).indeterminate).toBe(
      false,
    );
  });

  it("charts are unaffected by the bulk column checkbox; chart preferences untouched", async () => {
    render(
      <StoreProvider initialWorkspace={makeWorkspace()} initialBaseScenario={DEFAULT_SCENARIO_BASE}>
        <ProjectionView />
      </StoreProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    await waitFor(() => expect(document.querySelector(".projection-table")).toBeTruthy());
    const chartsBefore = document.querySelectorAll(".chart-grid figure").length;
    openGear();
    const bulk = screen.getByRole("checkbox", { name: "Select all columns" }) as HTMLInputElement;
    expect(bulk.checked).toBe(true);
    // Chart checkboxes are separate controls, unaffected by the bulk control.
    expect(screen.queryByRole("checkbox", { name: "Tax by component" })).toBeNull();
    clickBulk();
    expect(document.querySelectorAll(".chart-grid figure").length).toBe(chartsBefore);
  });
});

describe("persisted Run scenario selection (projectionScenarioId)", () => {
  const resolvedRunner = () => Promise.resolve(emptyOutcome);
  const probeScenario = () => JSON.parse(screen.getByTestId("projection-scenario-state").textContent ?? "null");
  const dropdownValue = () => (screen.getByRole("combobox", { name: /scenario to run/i }) as HTMLSelectElement).value;

  function RemountableProjection() {
    const [key, setKey] = useState(0);
    return (
      <>
        <button type="button" onClick={() => setKey((k) => k + 1)}>
          Remount projection
        </button>
        <ProjectionView key={key} />
      </>
    );
  }

  it("manual selection persists; the baseline choice persists the explicit stable base id (not null)", () => {
    render(
      <StoreProvider initialWorkspace={makeWorkspaceWithScenario()} initialBaseScenario={DEFAULT_SCENARIO_BASE}>
        <ProjectionView />
        <HiddenColumnsProbe />
      </StoreProvider>,
    );
    // Default (no preference): null — absence is the unset default (the base).
    expect(probeScenario()).toBeNull();
    selectScenario("scen-a");
    expect(probeScenario()).toBe("scen-a");
    expect(dropdownValue()).toBe("scen-a");
    // Choosing baseline persists the RAW empty option "" — an EXPLICIT base
    // choice (the null action is reserved for clearing; it is never "base").
    selectScenario("");
    expect(probeScenario()).toBe("");
    expect(dropdownValue()).toBe("");
  });

  it("mount restores a valid stored preference; an unknown (stale) id clears and falls back to baseline", () => {
    const ws = makeWorkspaceWithScenario();
    ws.projectionScenarioId = "scen-b";
    const first = render(
      <StoreProvider initialWorkspace={ws} initialBaseScenario={DEFAULT_SCENARIO_BASE}>
        <ProjectionView />
        <HiddenColumnsProbe />
      </StoreProvider>,
    );
    expect(dropdownValue()).toBe("scen-b");
    expect(probeScenario()).toBe("scen-b");
    first.unmount();

    // Stale preference: the scenario no longer exists → baseline, and the dead
    // id is persist-cleared.
    ws.projectionScenarioId = "gone";
    render(
      <StoreProvider initialWorkspace={ws} initialBaseScenario={DEFAULT_SCENARIO_BASE}>
        <ProjectionView />
        <HiddenColumnsProbe />
      </StoreProvider>,
    );
    expect(dropdownValue()).toBe("");
    expect(probeScenario()).toBeNull();
  });

  it("choosing base is retained on remount even when the plan's most recent run is a saved-scenario run", async () => {
    render(
      <StoreProvider
        initialWorkspace={makeWorkspaceWithScenario()}
        initialBaseScenario={DEFAULT_SCENARIO_BASE}
        simulationRunner={resolvedRunner}
      >
        <RemountableProjection />
        <HiddenColumnsProbe />
      </StoreProvider>,
    );
    selectScenario("scen-a");
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    await waitFor(() => expect(document.querySelector(".run-stamp")?.textContent).toContain("Scenario A"));
    expect(probeScenario()).toBe("scen-a");
    // The user then explicitly chooses the baseline: persisted as the RAW
    // empty option "" (explicit base, not an absence/clear).
    selectScenario("");
    expect(probeScenario()).toBe("");
    // Remount (fresh view instance): the derived selection never invents a
    // fallback to the older saved-scenario run — an explicit preference stands.
    fireEvent.click(screen.getByRole("button", { name: "Remount projection" }));
    expect(dropdownValue()).toBe("");
    expect(probeScenario()).toBe("");
  });

  it("a workspace import replacement adopts the imported preference (valid id), or baseline when absent", () => {
    let dispatchRef: ((action: Parameters<ReturnType<typeof useWorkspace>["dispatch"]>[0]) => void) | undefined;
    function DispatchProbe() {
      const ws = useWorkspace();
      dispatchRef = ws.dispatch;
      return null;
    }
    render(
      <StoreProvider initialWorkspace={makeWorkspaceWithScenario()} initialBaseScenario={DEFAULT_SCENARIO_BASE}>
        <ProjectionView />
        <DispatchProbe />
        <HiddenColumnsProbe />
      </StoreProvider>,
    );
    selectScenario("scen-a");
    expect(probeScenario()).toBe("scen-a");
    // Import a workspace whose own preference is Scenario B — the view reads the
    // NEW preference, not the old local state.
    const imported = makeWorkspaceWithScenario();
    imported.projectionScenarioId = "scen-b";
    act(() => {
      dispatchRef?.({ type: "workspace/loaded", workspace: imported });
    });
    expect(dropdownValue()).toBe("scen-b");
    expect(probeScenario()).toBe("scen-b");
    // An import WITHOUT a preference falls back to baseline.
    const importedPlain = makeWorkspaceWithScenario();
    act(() => {
      dispatchRef?.({ type: "workspace/loaded", workspace: importedPlain });
    });
    expect(dropdownValue()).toBe("");
    expect(probeScenario()).toBeNull();
  });

  it("deleting the selected scenario while mounted clears the stale preference and falls back to baseline", async () => {
    const workspace = makeWorkspaceWithScenario();
    let dispatchRef: ((action: Parameters<ReturnType<typeof useWorkspace>["dispatch"]>[0]) => void) | undefined;
    function DispatchProbe() {
      const ws = useWorkspace();
      dispatchRef = ws.dispatch;
      return null;
    }
    render(
      <StoreProvider initialWorkspace={workspace} initialBaseScenario={DEFAULT_SCENARIO_BASE}>
        <ProjectionView />
        <DispatchProbe />
        <HiddenColumnsProbe />
      </StoreProvider>,
    );
    selectScenario("scen-a");
    expect(probeScenario()).toBe("scen-a");
    act(() => {
      dispatchRef?.({ type: "scenario/remove", delta: workspace.scenarios[0]! });
    });
    // Deleting the selected scenario falls back to the base — and the backend
    // records that fallback as an EXPLICIT base choice ("", not a clear), so it
    // survives remounts like any other deliberate selection.
    expect(dropdownValue()).toBe("");
    expect(probeScenario()).toBe("");
  });
});

describe("run analysis summary collapse persistence (projectionRunSummaryCollapsed)", () => {
  const probeCollapsed = () => JSON.parse(screen.getByTestId("run-summary-collapsed-state").textContent ?? "null");

  function renderHistorical(collapsed?: boolean) {
    const plan = makeSamplePlan();
    plan.profile.endAge = plan.profile.currentAge + 1;
    const base = { ...DEFAULT_SCENARIO_BASE, simMode: "historical" as const, historicalConfig: { startYear: 1872 } };
    const ws = makeWorkspace(plan);
    if (collapsed !== undefined) ws.projectionRunSummaryCollapsed = collapsed;
    render(
      <StoreProvider initialWorkspace={ws} initialBaseScenario={base}>
        <ProjectionView />
        <HiddenColumnsProbe />
      </StoreProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    return waitFor(() => expect(runAnalysisDetails()).toBeTruthy());
  }

  it("default (no preference): expanded, and mounting writes nothing (no initial clobber)", async () => {
    await renderHistorical();
    expect(runAnalysisDetails().open).toBe(true);
    expect(probeCollapsed()).toBeNull();
  });

  it("seeded collapsed preference: restored closed on mount without any write", async () => {
    await renderHistorical(true);
    expect(runAnalysisDetails().open).toBe(false);
    expect(probeCollapsed()).toBe(true);
  });

  it("toggling persists the actual state only when it changes: collapse writes true, expand writes false explicitly", async () => {
    await renderHistorical();
    const toggleSummary = () => {
      // jsdom flips the native details state on summary click but does not emit
      // the non-bubbling "toggle" event through React's listener — dispatch what
      // the browser would fire (the guard makes a double dispatch harmless).
      fireEvent.click(runAnalysisDetails().querySelector("summary")!);
      fireEvent(runAnalysisDetails(), new Event("toggle"));
    };
    // Collapse → true.
    toggleSummary();
    expect(runAnalysisDetails().open).toBe(false);
    expect(probeCollapsed()).toBe(true);
    // Expand → false persisted EXPLICITLY (not a clear-to-absent).
    toggleSummary();
    expect(runAnalysisDetails().open).toBe(true);
    expect(probeCollapsed()).toBe(false);
    // No further changes → no further writes (guard re-dispatches are no-ops).
    fireEvent(runAnalysisDetails(), new Event("toggle"));
    expect(probeCollapsed()).toBe(false);
  });
});

describe("canonical column order: each named group's Total is last", () => {
  const groupTotals: Record<string, string> = {
    Income: "Total income",
    Payroll: "Total withheld",
    "Cash accounts": "Total interest",
    Tax: "Total",
    Withdrawals: "Total withdrawn",
    Contributions: "Total contributed",
    Balances: "Total assets",
  };

  it("canonical registry: every named group ends with its group-total column; groups stay contiguous; ids unchanged", () => {
    const cols = columns();
    let prevGroup: string | null = null;
    const seen = new Set<string>();
    const lastOfGroup = new Map<string, (typeof cols)[number]>();
    for (const col of cols) {
      if (col.group !== null) {
        if (prevGroup !== col.group) expect(seen.has(col.group)).toBe(false);
        seen.add(col.group);
      }
      prevGroup = col.group;
      if (col.group !== null) lastOfGroup.set(col.group, col);
    }
    expect([...lastOfGroup.keys()]).toEqual(Object.keys(groupTotals));
    for (const [group, col] of lastOfGroup) {
      expect(col.total).toBe(true);
      expect(col.label).toBe(groupTotals[group]);
    }
    // Tax: the Marginal-rate diagnostic precedes the Total so the total is the
    // band's last column — stable ids, only the canonical order moved.
    expect(cols.filter((col) => col.group === "Tax").map((col) => col.id)).toEqual([
      "tax.federal",
      "tax.provincial",
      "tax.surtax",
      "tax.oasClawback",
      "tax.marginalRate",
      "tax.total",
    ]);
  });

  it("column picker groups repeated column names so the TFSA withdrawal checkbox is unambiguous", async () => {
    render(
      <StoreProvider initialWorkspace={makeWorkspace()} initialBaseScenario={DEFAULT_SCENARIO_BASE}>
        <ProjectionView />
      </StoreProvider>,
    );
    await runProjectionToCashflow();
    openProjectionSettings("Table settings");
    const withdrawals = screen.getByRole("group", { name: "Withdrawals" });
    const contributions = screen.getByRole("group", { name: "Contributions" });
    const tfsaWithdrawal = within(withdrawals).getByRole("checkbox", { name: "TFSA" }) as HTMLInputElement;
    expect(tfsaWithdrawal).not.toBe(within(contributions).getByRole("checkbox", { name: "TFSA" }));
    expect(tfsaWithdrawal.checked).toBe(true);
    fireEvent.click(tfsaWithdrawal);
    expect(tfsaWithdrawal.checked).toBe(false);
    expect((within(contributions).getByRole("checkbox", { name: "TFSA" }) as HTMLInputElement).checked).toBe(true);
  });

  it("column config list: each group's last checkbox is the total; no Show everything button", async () => {
    render(
      <StoreProvider initialWorkspace={makeWorkspace()} initialBaseScenario={DEFAULT_SCENARIO_BASE}>
        <ProjectionView />
      </StoreProvider>,
    );
    await runProjectionToCashflow();
    openProjectionSettings("Table settings");
    const groups = Array.from(document.querySelectorAll(".projection-settings-menu .settings-group"));
    // "Other" holds the standalone Taxable column, which sits canonically between
    // the Cash accounts and Tax groups; Payroll sits right after Income.
    expect(groups.map((group) => group.querySelector(".settings-group-name")!.textContent)).toEqual([
      "Income",
      "Payroll",
      "Cash accounts",
      "Other",
      "Tax",
      "Withdrawals",
      "Contributions",
      "Balances",
    ]);
    for (const group of groups) {
      const name = group.querySelector(".settings-group-name")!.textContent!;
      const labels = Array.from(group.querySelectorAll("label")).map((label) => label.textContent!.trim());
      if (groupTotals[name] !== undefined) expect(labels.at(-1)).toBe(groupTotals[name]);
    }
    expect(screen.queryByRole("button", { name: "Show everything" })).toBeNull();
  });

  it("rendered table: the Tax band's last column header is the Total, Marginal right before it; Income band likewise", async () => {
    renderView();
    await runProjectionToCashflow();
    await waitFor(() => expect(document.querySelector(".projection-table")).toBeTruthy());
    const results = screen.getByRole("region", { name: "Year-by-year projection results" });
    const groupHeaders = Array.from(results.querySelectorAll("thead tr:first-child th"));
    const dataHeaders = Array.from(results.querySelectorAll("thead tr:last-child th"));
    const bandCells = (groupName: string, span: number) => {
      const header = groupHeaders.find((th) => th.textContent === groupName);
      expect(header?.getAttribute("colspan")).toBe(String(span));
      // Body columns start at the age-toggle column; the first two data headers
      // (Age, Household calendar year) are covered by the leading empty spans.
      let start = 0;
      for (const th of groupHeaders) {
        if (th === header) break;
        start += Number(th.getAttribute("colspan") ?? 1);
      }
      return dataHeaders.slice(start, start + span);
    };
    // Income: the band's last header is the Total (described-by its note).
    expect(bandCells("Income", 7).at(-1)!.getAttribute("aria-describedby")).toBe("col-note-income.total");
    // Tax: Marginal rate comes right before the Total, which ends the band.
    expect(bandCells("Tax", 6).at(-1)!.getAttribute("aria-describedby")).toBe("col-note-tax.total");
    expect(bandCells("Tax", 6).at(-2)!.textContent).toBe("Marginal");
  });
});

describe("run analysis collapsible", () => {
  it("plain deterministic run with no analysis content renders NO empty collapsible", async () => {
    renderView();
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    await waitFor(() => expect(document.querySelector(".run-stamp")).toBeTruthy());
    expect(screen.queryByText("Run analysis")).toBeNull();
    expect(document.querySelector(".run-stamp")).toBeTruthy();
    expect(document.querySelector(".chart-grid")).toBeTruthy();
  });

  it("native details, expanded by default, wraps the WHOLE RunAnalysisSummary box (all modes); stamp/charts stay outside; state not persisted", async () => {
    const plan = makeSamplePlan();
    plan.profile.endAge = plan.profile.currentAge + 1;
    const base = { ...DEFAULT_SCENARIO_BASE, simMode: "historical" as const, historicalConfig: { startYear: 1872 } };
    renderView(makeWorkspace(plan), undefined, base);
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    const analysis = await screen.findByRole("complementary", { name: "Historical results" });
    const details = runAnalysisDetails();
    expect(details).toBeTruthy();
    expect(details.open).toBe(true);
    expect(within(details.querySelector("summary")!).getByText("Run analysis")).toBeTruthy();
    // The entire analysis box lives INSIDE the collapsible — not only the MC metrics.
    expect(details.contains(analysis)).toBe(true);
    // Context stamp and charts live OUTSIDE it.
    expect(details.querySelector(".run-stamp")).toBeNull();
    expect(details.querySelector(".chart-grid")).toBeNull();
    expect(document.querySelector(".run-stamp")).toBeTruthy();
    fireEvent.click(details.querySelector("summary")!);
    expect(details.open).toBe(false);
  });

  it("monte carlo mode: the ensemble box is inside the collapsible; charts stay outside", async () => {
    const mcOutcome = {
      result: { years: [], summary: { success: true, finalNetWorth: 20_000 } },
      analysis: {
        mode: "montecarlo",
        successRate: 0.73,
        percentileNetWorth: { p10: 10_000, p50: 20_000, p90: 30_000 },
        representativeRun: 411,
      },
    } as unknown as RunOutcome;
    renderView(makeWorkspace(), () => Promise.resolve(mcOutcome));
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    const analysis = await screen.findByRole("complementary", { name: "Monte Carlo results" });
    const details = runAnalysisDetails();
    expect(details).toBeTruthy();
    expect(details.open).toBe(true);
    expect(details.contains(analysis)).toBe(true);
    expect(details.querySelector(".chart-grid")).toBeNull();
    expect(document.querySelector(".chart-grid")).toBeTruthy();
  });

  it("deterministic run with a tax-minimizing plan: the planning comparison box is inside the collapsible", async () => {
    const plannedOutcome = {
      result: {
        years: [],
        summary: { success: true, finalNetWorth: 790_000 },
        withdrawalPlan: {
          strategy: "tax-minimizing",
          status: "optimized",
          planningBasis: "One deterministic evaluation using the selected return assumptions.",
          plannedWithdrawals: [{ age: 66, netRrspDraw: 12_500 }],
          comparison: {
            manualTotalTax: 40_000,
            optimizedTotalTax: 35_000,
            manualFinalNetWorth: 800_000,
            optimizedFinalNetWorth: 790_000,
            manualSuccess: false,
            optimizedSuccess: true,
            manualGisTotal: 20_000,
            optimizedGisTotal: 24_000,
            selectionRule: "Feasibility first, then lower total tax; bounded heuristic.",
          },
        },
      },
    } as unknown as RunOutcome;
    renderView(makeWorkspace(), () => Promise.resolve(plannedOutcome));
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    const analysis = await screen.findByRole("complementary", { name: "Tax strategy planning comparison" });
    const details = runAnalysisDetails();
    expect(details).toBeTruthy();
    expect(details.open).toBe(true);
    expect(details.contains(analysis)).toBe(true);
    expect(details.querySelector(".chart-grid")).toBeNull();
    expect(document.querySelector(".chart-grid")).toBeTruthy();
  });
});

describe("YearDetailRow payroll card", () => {
  function detailYear(payroll?: YearResult["payroll"]): YearResult {
    return {
      age: 45,
      income: { employment: 95_000, cpp: 0, oas: 0, gis: 0, other: 0 },
      taxableIncome: 0,
      tax: { federal: 0, provincial: 0, surtax: 0, oasClawback: 0, total: 0, marginalRate: 0.2 },
      withdrawals: { tfsa: 0, rrsp: 0, nonreg: 0 },
      contributions: { tfsa: 0, rrsp: 0, nonreg: 0 },
      savings: { tfsa: 0, rrsp: 0, nonreg: 0, mortgage: 0 },
      expenses: 0,
      shortfall: 0,
      balances: { tfsa: 0, rrsp: 0, nonreg: 0, cash: 0, home: 0, debt: 0 },
      netWorth: 0,
      tfsaRoom: 0,
      rrspRoom: 0,
      events: [],
      warnings: [],
      ...(payroll ? { payroll } : {}),
    } as YearResult;
  }
  const withheld = {
    cppBase: 4230.45,
    cppAdditional: 500,
    cpp2: 416,
    ei: 1123.07,
    total: 6269.52,
    enhancedCppDeduction: 916,
    eiRefund: 1123.07,
  };

  function renderCard(payroll?: YearResult["payroll"]) {
    return render(
      <table>
        <tbody>
          <YearDetailRow age={45} year={detailYear(payroll)} expanded colSpan={3} />
        </tbody>
      </table>,
    );
  }

  it("shows an honest older-run hint when payroll is missing, and a fresh no-wages/zero copy when nothing was withheld", () => {
    const missing = renderCard();
    expect(screen.getByText(/no payroll breakdown was recorded for this saved result/i)).toBeTruthy();
    expect(
      within(screen.getByRole("region", { name: "Payroll deductions" })).getByText(/re-run the projection/i),
    ).toBeTruthy();
    missing.unmount();
    // Zero withholding does NOT mean payroll is off — no wages or age-ineligibility can cause it.
    const zero = renderCard({
      cppBase: 0,
      cppAdditional: 0,
      cpp2: 0,
      ei: 0,
      total: 0,
      enhancedCppDeduction: 0,
      eiRefund: 0,
    });
    expect(screen.getByText(/no employee payroll deductions were withheld this year/i)).toBeTruthy();
    expect(screen.queryByText(/payroll collection is off/i)).toBeNull();
    zero.unmount();
  });

  it("details cash employment income, each deduction, the EI refund, and the corrected credit scope", () => {
    renderCard(withheld);
    const card = screen.getByRole("region", { name: "Payroll deductions" });
    const text = card.textContent ?? "";
    expect(text).toContain("Cash employment income");
    expect(text).toContain(fmtMoneyDetail(95_000));
    expect(text).toContain(fmtMoneyDetail(4230.45));
    expect(text).toContain(fmtMoneyDetail(500));
    expect(text).toContain(fmtMoneyDetail(416));
    expect(text).toContain(fmtMoneyDetail(1123.07));
    expect(text).toContain(fmtMoneyDetail(6269.52));
    // Credits attach to base CPP contributions and eligible EI PREMIUMS — never to the refund.
    expect(text).toMatch(/base CPP contributions and eligible EI premiums earn non-refundable tax credits/i);
    expect(text).not.toMatch(/EI refund earns? a credit|refund.*non-refundable credit/i);
    expect(text).toMatch(/enhanced CPP portion/i);
    expect(text).toContain(fmtMoneyDetail(916));
    expect(text).toMatch(/single-employer annual approximation/i);
    expect(text).toMatch(/PRB/i);
  });
});

describe("Reset runs", () => {
  function RunsProbe() {
    const runs = useRuns();
    const { activeRunId, workspace } = useWorkspace();
    return (
      <output data-testid="runs-state">
        {JSON.stringify({
          count: runs.length,
          activeRunId,
          plan: workspace.plan,
          scenarios: workspace.scenarios,
          baseScenario: workspace.baseScenario,
          projectionScenarioId: workspace.projectionScenarioId,
          hiddenProjectionColumns: workspace.hiddenProjectionColumns,
        })}
      </output>
    );
  }

  it("is hidden with no run history, clears results after a run, and keeps the workspace intact", async () => {
    const workspace = makeWorkspace();
    workspace.scenarios.push({
      id: "scen-a",
      name: "Scenario A",
      basePlanId: "plan-test",
      simMode: "deterministic",
      overrides: {},
    });
    workspace.projectionScenarioId = "scen-a";
    workspace.hiddenProjectionColumns = ["tax.total"];
    render(
      <StoreProvider
        initialWorkspace={workspace}
        initialBaseScenario={DEFAULT_SCENARIO_BASE}
        simulationRunner={async () => emptyOutcome}
      >
        <ProjectionView />
        <RunsProbe />
      </StoreProvider>,
    );
    expect(screen.queryByRole("button", { name: "Reset runs" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    await waitFor(() => expect(document.querySelector(".run-stamp")).toBeTruthy());
    const before = JSON.parse(screen.getByTestId("runs-state").textContent ?? "{}");
    expect(before.count).toBe(1);
    expect(before.activeRunId).toBeTruthy();

    const reset = screen.getByRole("button", { name: "Reset runs" });
    expect(reset.classList.contains("icon-button-danger")).toBe(true);
    expect(document.getElementById(reset.getAttribute("aria-describedby")!)!.textContent).toMatch(
      /plan, scenarios, base settings and preferences are kept/i,
    );
    fireEvent.click(reset);

    expect(document.querySelector(".run-stamp")).toBeNull();
    expect(screen.getByText(/run the projection/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reset runs" })).toBeNull();
    const after = JSON.parse(screen.getByTestId("runs-state").textContent ?? "{}");
    expect(after).toMatchObject({ count: 0, activeRunId: null });
    expect(after.plan).toEqual(before.plan);
    expect(after.scenarios).toEqual(before.scenarios);
    expect(after.baseScenario).toEqual(before.baseScenario);
    expect(after.projectionScenarioId).toBe("scen-a");
    expect(after.hiddenProjectionColumns).toEqual(["tax.total"]);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Run projection" })));
  });

  it("works while a projection is running and discards its late completion", async () => {
    let finish: (() => void) | undefined;
    const simulationRunner: SimulationRunner = () =>
      new Promise((resolve) => {
        finish = () => resolve(emptyOutcome);
      });
    render(
      <StoreProvider
        initialWorkspace={makeWorkspace()}
        initialBaseScenario={DEFAULT_SCENARIO_BASE}
        simulationRunner={simulationRunner}
      >
        <ProjectionView />
        <RunsProbe />
      </StoreProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /run projection/i }));
    expect(screen.getByText("Projection running in the background…")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reset runs" }));
    expect(screen.queryByText("Projection running in the background…")).toBeNull();
    expect(screen.getByText(/run the projection/i)).toBeTruthy();
    expect(JSON.parse(screen.getByTestId("runs-state").textContent ?? "{}").count).toBe(0);
    finish?.();
    await waitFor(() => expect(JSON.parse(screen.getByTestId("runs-state").textContent ?? "{}").count).toBe(0));
    expect(document.querySelector(".run-stamp")).toBeNull();
  });
});

describe("today's dollars toggle", () => {
  function DollarBasisProbe() {
    const { workspace } = useWorkspace();
    return (
      <output data-testid="dollar-basis">
        {JSON.stringify([workspace.projectionTodaysDollars, workspace.projectionInflationRate])}
      </output>
    );
  }

  const lastDecadeText = () => Array.from(document.querySelectorAll(".decade-row")).at(-1)!.textContent;

  it("deflates later years, persists the choice, and validates the inflation rate", async () => {
    render(
      <StoreProvider initialWorkspace={makeWorkspace()} initialBaseScenario={DEFAULT_SCENARIO_BASE}>
        <ProjectionView />
        <DollarBasisProbe />
      </StoreProvider>,
    );
    await runProjectionToCashflow();
    await waitFor(() => expect(document.querySelectorAll(".decade-row").length).toBeGreaterThan(1));
    const nominal = lastDecadeText();
    expect(screen.getByText(/Amounts are nominal/)).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox", { name: "Show in today’s dollars" }));
    expect(screen.getByTestId("dollar-basis").textContent).toBe("[true,0.02]");
    expect(screen.getByText(/discounted 2% per year/)).toBeTruthy();
    await waitFor(() => expect(lastDecadeText()).not.toBe(nominal));

    const rate = screen.getByLabelText("Inflation (% per year)");
    fireEvent.change(rate, { target: { value: "80" } });
    expect(screen.getByRole("alert").textContent).toMatch(/between −50% and 50%/);
    expect(screen.getByTestId("dollar-basis").textContent).toBe("[true,0.02]");
    fireEvent.change(rate, { target: { value: "0" } });
    expect(screen.getByTestId("dollar-basis").textContent).toBe("[true,0]");
    await waitFor(() => expect(lastDecadeText()).toBe(nominal));

    fireEvent.click(screen.getByRole("checkbox", { name: "Show in today’s dollars" }));
    expect(screen.getByTestId("dollar-basis").textContent).toBe("[false,0]");
    expect(screen.queryByLabelText("Inflation (% per year)")).toBeNull();
  });
});
