import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Action } from "../../domain/actions";
import { createEmptyWorkspace } from "../../domain/defaults";
import { runScenario } from "../../domain/run";
import { StoreProvider, useWorkspace } from "../../store/api";
import type { SimulationRunner } from "../../store/simulationWorkerProtocol";
import { ProjectionView } from "../projection/ProjectionView";
import { CompareView } from "./CompareView";
import { useState } from "react";
import { makeSamplePlan, makeWorkspace } from "../projection/testFixtures";

// Mid-year so the local calendar year is 2026 in every timezone (a midnight-UTC clock reads as 2025 west of UTC).
const NOW = () => "2026-06-15T12:00:00Z";

function fixture() {
  const plan = makeSamplePlan();
  plan.profile.endAge = 67;
  delete plan.incomes[0]!.endAge;
  plan.incomes[0]!.endAtRetirement = true;
  const workspace = makeWorkspace(plan);
  workspace.projectionActiveTab = "compare";
  workspace.scenarios = [
    {
      id: "early",
      name: "Earlier retirement",
      basePlanId: "plan-test",
      simMode: "deterministic",
      overrides: { retirementAge: 62 },
      benefits: { cpp: false, oas: true, gis: true },
    },
    { id: "base", name: "Base scenario", basePlanId: "plan-test", simMode: "deterministic", overrides: {} },
    { id: "another", name: "Foreign scenario", basePlanId: "different-plan", simMode: "deterministic", overrides: {} },
  ];
  return workspace;
}

function mount(workspace = fixture(), runner?: SimulationRunner, edit?: Action) {
  function Edit() {
    const { dispatch } = useWorkspace();
    return edit ? <button onClick={() => dispatch(edit)}>Edit workspace</button> : null;
  }
  function Routes() {
    const [route, setRoute] = useState<"Projection" | "Compare">("Compare");
    return (
      <>
        <button onClick={() => setRoute("Projection")}>Go to Projection</button>
        <button onClick={() => setRoute("Compare")}>Go to Compare</button>
        {route === "Compare" ? <CompareView /> : <ProjectionView />}
      </>
    );
  }
  return render(
    <StoreProvider initialWorkspace={workspace} now={NOW} simulationRunner={runner}>
      <Routes />
      <Edit />
    </StoreProvider>,
  );
}

const run = () => fireEvent.click(screen.getByRole("button", { name: "Run comparison" }));
async function outcomes() {
  const summary = await screen.findByText("Outcomes and assumptions");
  if (!summary.closest("details")?.open) fireEvent.click(summary);
  return screen.getByRole("region", { name: "Side-by-side scenario outcomes" });
}
const goTo = (name: "Projection" | "Compare") => fireEvent.click(screen.getByRole("button", { name: `Go to ${name}` }));
const comparisonTabs = () => within(screen.getByRole("tablist", { name: "Comparison view" }));
const cells = (region: HTMLElement, row: RegExp) =>
  within(within(region).getByRole("rowheader", { name: row }).closest("tr")!)
    .getAllByRole("cell")
    .map((cell) => cell.textContent);

describe("Compare tab", () => {
  it("runs real scenario changes explicitly, shows aligned metrics and keyboard chart points, and preserves single-run controls", async () => {
    const workspace = fixture();
    workspace.plan.rrspDeductionLimit = 50_000;
    workspace.plan.savingsPolicy = [
      { id: "match", target: "rrsp-match", priority: 1, perYearCap: 500, matchRate: 0.5 },
    ];
    mount(workspace);
    expect(screen.queryByRole("button", { name: "Run projection" })).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("tablist", { name: "Comparison view" })).toBeNull();
    expect(screen.getByText(/run the comparison to see charts/i)).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Foreign scenario" })).toBeNull();
    run();
    const region = await outcomes();
    // Averaged over the shared retirement years (ages 65-67). Early scenario vs baseline, per year:
    // CPP is switched off: -8,000. GIS is lower, not higher: the earlier retiree has drawn more RRSP,
    // and prior-year withdrawals count as GIS income (F8). GIS 6,172.39 / 7,205.15 / 6,721.29 vs 8,166.80
    // in the baseline, averaging -1,467.19. OAS is equal (9,150). The comparison adds no other cash
    // term here, so the difference is exactly -8,000 - 1,467.19 = -9,467.19 (baseline $25,317, early $15,850).
    // The run starts at age 45 because NOW is mid-2026; it matches runScenario(plan, resolveScenario(...)).
    expect(cells(region, /average retirement income/i)[1]).toMatch(/−\$9,467 vs baseline/);
    expect(cells(region, /lifetime taxes/i)[1]).toMatch(/−\$/);
    expect(cells(region, /net worth at shared end/i)[1]).toMatch(/−\$/);
    const assumptions = screen.getByRole("region", { name: "Resolved scenario assumptions" });
    expect(cells(assumptions, /retirement age/i)).toEqual(["Age 65", "Age 62Changed"]);
    expect(cells(assumptions, /benefits enabled/i)).toEqual(["CPP, OAS, GIS", "OAS, GISChanged"]);
    const charts = within(screen.getByRole("group", { name: "Income sources" }));
    const baselineChart = within(charts.getByRole("figure", { name: /Base scenario/ }));
    const alternativeChart = within(charts.getByRole("figure", { name: /Earlier retirement/ }));
    fireEvent.keyDown(baselineChart.getByRole("img"), { key: "End" });
    expect(baselineChart.getByRole("status").textContent).toMatch(/Base scenario · 2048 \(age 67\).*CPP \$8,000/);
    const crosshairX = (chart: ReturnType<typeof within>) =>
      chart.getByRole("img").querySelector(".chart-interaction-crosshair")?.getAttribute("x1") ?? null;
    expect(crosshairX(baselineChart)).not.toBeNull();
    expect(crosshairX(alternativeChart)).toBe(crosshairX(baselineChart));
    expect(alternativeChart.queryByRole("status")).toBeNull();
    fireEvent.keyDown(alternativeChart.getByRole("img"), { key: "End" });
    expect(baselineChart.queryByRole("status")).toBeNull();
    expect(alternativeChart.getByRole("status").textContent).toMatch(/Earlier retirement · 2048 \(age 67\).*CPP \$0/);
    const yTicks = (chart: ReturnType<typeof within>) =>
      [...chart.getByRole("img").querySelectorAll('text[text-anchor="end"]')].map((row) => row.textContent);
    expect(yTicks(baselineChart)).toEqual(yTicks(alternativeChart));

    const chartSettings = within(screen.getByRole("tabpanel", { name: "Charts" })).getByLabelText("Chart settings");
    fireEvent.click(chartSettings);
    const chartToggle = within(chartSettings.parentElement!).getByRole("checkbox", { name: "Income sources" });
    fireEvent.click(chartToggle);
    expect(screen.queryByRole("group", { name: "Income sources" })).toBeNull();
    fireEvent.click(chartToggle);

    const chartsTab = comparisonTabs().getByRole("tab", { name: "Charts", selected: true });
    fireEvent.keyDown(chartsTab, { key: "ArrowRight" });
    const cashflowTab = comparisonTabs().getByRole("tab", { name: "Cashflow", selected: true });
    expect(document.activeElement).toBe(cashflowTab);
    expect(screen.queryByRole("group", { name: "Income sources" })).toBeNull();
    const cashflowPanel = within(screen.getByRole("tabpanel", { name: "Cashflow" }));
    expect(cashflowPanel.getByRole("region", { name: "Cashflow projection comparison" })).toBeTruthy();
    const baseline = within(cashflowPanel.getByRole("region", { name: "Base scenario" }));
    const alternative = within(cashflowPanel.getByRole("region", { name: "Earlier retirement" }));
    expect(baseline.getByRole("group", { name: "Cashflow Sankey diagram" })).toBeTruthy();
    expect(alternative.getByRole("group", { name: "Cashflow Sankey diagram" })).toBeTruthy();
    const beginning = (scope: typeof baseline) =>
      scope.getByRole<HTMLInputElement>("slider", { name: "Beginning year" });
    const firstYear = Number(beginning(baseline).getAttribute("aria-valuetext"));
    fireEvent.change(beginning(baseline), { target: { value: String(2044 - firstYear) } });
    expect(beginning(alternative).getAttribute("aria-valuetext")).toBe("2044");
    expect(baseline.getByText(/Employer match → RRSP/, { selector: "strong" })).toBeTruthy();
    expect(alternative.queryByText(/Employer match → RRSP/)).toBeNull();
    fireEvent.change(beginning(baseline), { target: { value: String(2048 - firstYear) } });
    fireEvent.click(alternative.getByRole("checkbox", { name: "Show accounts" }));
    expect(baseline.getByRole<HTMLInputElement>("checkbox", { name: "Show accounts" }).checked).toBe(true);
    expect(baseline.getByRole("button", { name: /CPP to Cashflow pool, \$8,000/ })).toBeTruthy();
    const tableSettings = cashflowPanel.getByLabelText("Table settings");
    fireEvent.click(tableSettings);
    const tableToggle = within(tableSettings.parentElement!).getByRole("checkbox", { name: "Select all columns" });
    const comparisonTable = within(cashflowPanel.getByRole("region", { name: "Cashflow projection comparison" }));
    const fullColumnCount = comparisonTable.getAllByRole("columnheader").length;
    fireEvent.click(tableToggle);
    expect(comparisonTable.getAllByRole("columnheader").length).toBeLessThan(fullColumnCount);
    expect(beginning(baseline).getAttribute("aria-valuetext")).toBe("2048");
    fireEvent.click(tableToggle);
    expect(alternative.queryByRole("button", { name: /CPP to Cashflow pool/ })).toBeNull();
    const ids = [...document.querySelectorAll("[id]")].map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    fireEvent.keyDown(cashflowTab, { key: "Home" });
    expect(comparisonTabs().getByRole("tab", { name: "Charts", selected: true })).toBe(document.activeElement);
    expect(await screen.findByRole("group", { name: "Income sources" })).toBeTruthy();
    fireEvent.click(comparisonTabs().getByRole("tab", { name: "Cashflow" }));
    goTo("Projection");
    expect(screen.getByRole("button", { name: "Run projection" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reset runs" })).toBeNull();
    goTo("Compare");
    expect(await outcomes()).toBeTruthy();
    expect(comparisonTabs().getByRole("tab", { name: "Cashflow", selected: true })).toBeTruthy();
  });

  it("can select a saved baseline and two alternatives, with distinguishable duplicate names", async () => {
    mount();
    const base = screen.getByRole<HTMLSelectElement>("combobox", { name: "Baseline" });
    const second = screen.getByRole("combobox", { name: /alternative 2/i });
    fireEvent.change(second, { target: { value: "scenario:base" } });
    fireEvent.change(base, { target: { value: "early" } });
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Alternative 1" }).value).toBe("scenario:");
    run();
    const region = await outcomes();
    expect(within(region).getByRole("columnheader", { name: /Earlier retirement.*Baseline/ })).toBeTruthy();
    expect(within(region).getByRole("columnheader", { name: "Base scenario (2)" })).toBeTruthy();
    expect(
      within(screen.getByRole("group", { name: "Net worth" })).getByRole("figure", { name: /Base scenario \(2\)/ }),
    ).toBeTruthy();
    fireEvent.change(base, { target: { value: "" } });
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("status").textContent).toMatch(/selections changed/i);
  });

  it("labels Monte Carlo paths and historical windows separately from ensemble outcomes", async () => {
    const workspace = fixture();
    workspace.scenarios[0]!.simMode = "montecarlo";
    workspace.scenarios[0]!.mcConfig = { runs: 3, seed: 4, stdDev: { equity: 0.12, bond: 0.04, cash: 0.01 } };
    workspace.scenarios[1]!.simMode = "historical";
    workspace.scenarios[1]!.historicalConfig = { startYear: 1990 };
    workspace.scenarios[1]!.withdrawalStrategy = "tax-minimizing";
    workspace.projectionComparison = { baselineId: "", alternativeIds: ["early", "base"] };
    mount(workspace);
    run();
    const region = await outcomes();
    expect(cells(region, /displayed path/i)).toEqual([
      "Deterministic projection",
      expect.stringMatching(/Representative Monte Carlo path \(run \d+\)/),
      expect.stringMatching(/Representative historical path \(returns from \d+–\d+; \d+ windows tested\)/),
    ]);
    expect(cells(region, /monte carlo success rate/i)).toEqual(["—", expect.stringMatching(/%$/), "—"]);
    expect(cells(region, /historical windows that succeeded/i)).toEqual(["—", "—", expect.stringMatching(/%$/)]);
    expect(cells(region, /median final net worth/i)).toEqual([
      "—",
      expect.stringMatching(/\$/),
      expect.stringMatching(/\$/),
    ]);
    const assumptions = screen.getByRole("region", { name: "Resolved scenario assumptions" });
    expect(cells(assumptions, /annual return assumptions/i)[2]).toMatch(
      /Historical returns · planning rates 5% equity/,
    );
  });

  it("reuses only matching single runs and resets results while keeping selections", async () => {
    const runner = vi.fn<SimulationRunner>(async (plan, scenario) => runScenario(plan, scenario));
    mount(fixture(), runner, { type: "plan/setProfile", patch: { endAge: 66 } });

    goTo("Projection");
    fireEvent.click(screen.getByRole("button", { name: "Run projection" }));
    await screen.findByRole("figure", { name: "Net worth chart" });
    goTo("Compare");
    run();
    expect(await outcomes()).toBeTruthy();
    expect(runner.mock.calls.map(([, scenario]) => scenario.id)).toEqual(["base", "early"]);

    fireEvent.click(screen.getByRole("button", { name: "Edit workspace" }));
    expect(screen.queryByRole("region", { name: "Side-by-side scenario outcomes" })).toBeNull();
    run();
    expect(await outcomes()).toBeTruthy();
    expect(runner.mock.calls.map(([, scenario]) => scenario.id)).toEqual(["base", "early", "base", "early"]);
    const reset = screen.getByRole("button", { name: "Reset runs" });
    expect(reset.classList.contains("icon-button-danger")).toBe(true);
    expect(document.getElementById(reset.getAttribute("aria-describedby")!)?.textContent).toContain(
      "Clears generated runs and results only",
    );
    fireEvent.click(reset);
    expect(screen.queryByRole("table")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Run comparison" })));
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Alternative 1" }).value).toBe("scenario:early");
    goTo("Projection");
    expect(screen.queryByRole("figure", { name: "Net worth chart" })).toBeNull();
  });

  it("restores the selected result tab once the comparison finishes", async () => {
    let finish!: () => void;
    const runner = vi
      .fn<SimulationRunner>()
      .mockImplementationOnce(
        (plan, scenario) =>
          new Promise((resolve) => {
            finish = () => resolve(runScenario(plan, scenario));
          }),
      )
      .mockImplementation(async (plan, scenario) => runScenario(plan, scenario));
    mount({ ...fixture(), projectionComparisonActiveTab: "cashflow" }, runner);
    run();
    expect(screen.queryByRole("tablist", { name: "Comparison view" })).toBeNull();
    expect(runner.mock.calls[0]?.[2]?.aborted).toBe(false);
    await act(async () => finish());
    expect(comparisonTabs().getByRole("tab", { name: "Cashflow", selected: true })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Cashflow projection comparison" })).toBeTruthy();
    fireEvent.click(comparisonTabs().getByRole("tab", { name: "Charts" }));
    expect(screen.getByRole("group", { name: "Net worth" })).toBeTruthy();
    expect(runner).toHaveBeenCalledTimes(2);
  });

  it("runs sequentially and discards partial results on failure, then can retry", async () => {
    let finish!: () => void;
    const runner = vi
      .fn<SimulationRunner>()
      .mockImplementationOnce(
        (plan, scenario) =>
          new Promise((resolve) => {
            finish = () => resolve(runScenario(plan, scenario));
          }),
      )
      .mockRejectedValueOnce(new Error("Worker failed"))
      .mockImplementation(async (plan, scenario) => runScenario(plan, scenario));
    mount(fixture(), runner);
    run();
    expect(runner).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("table")).toBeNull();
    await act(async () => finish());
    expect(runner).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("alert").textContent).toBe("Earlier retirement — Worker failed");
    expect(screen.queryByRole("table")).toBeNull();
    run();
    expect(await outcomes()).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each(["cancel", "reset", "plan", "scenario", "delete", "switch plan", "leave tab", "unmount"] as const)(
    "aborts on %s, and ignores a late worker completion",
    async (reason) => {
      const workspace = fixture();
      workspace.projectionComparison = { baselineId: "", alternativeIds: ["early"] };
      const edits: Partial<Record<typeof reason, Action>> = {
        plan: { type: "plan/setProfile", patch: { endAge: 66 } },
        scenario: { type: "scenario/update", delta: { ...workspace.scenarios[0]!, name: "Edited" } },
        delete: { type: "scenario/remove", delta: workspace.scenarios[0]! },
        "switch plan": {
          type: "workspace/loaded",
          workspace: { ...createEmptyWorkspace(), projectionActiveTab: "compare" },
        },
      };
      let finish!: () => void;
      const runner = vi.fn<SimulationRunner>(
        (plan, scenario) =>
          new Promise((resolve) => {
            finish = () => resolve(runScenario(plan, scenario));
          }),
      );
      const view = mount(workspace, runner, edits[reason]);
      run();
      const signal = runner.mock.calls[0]?.[2];
      if (reason === "unmount") view.unmount();
      else if (reason === "leave tab") goTo("Projection");
      else
        fireEvent.click(
          screen.getByRole("button", {
            name: reason === "cancel" ? "Cancel comparison" : reason === "reset" ? "Reset runs" : "Edit workspace",
          }),
        );
      expect(signal?.aborted).toBe(true);
      await act(async () => finish());
      expect(runner).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("region", { name: "Side-by-side scenario outcomes" })).toBeNull();
      if (reason === "delete") {
        expect(screen.queryByRole("option", { name: "Earlier retirement" })).toBeNull();
        expect(screen.getByRole<HTMLButtonElement>("button", { name: "Run comparison" }).disabled).toBe(true);
      }
      if (reason === "reset") {
        expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Alternative 1" }).value).toBe("scenario:early");
        expect(screen.queryByRole("status")).toBeNull();
      }
    },
  );
});
