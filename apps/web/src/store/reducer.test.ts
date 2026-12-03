import { describe, expect, it } from "vitest";
import type { Plan } from "@retire-plan/engine";
import { defaultTarget } from "../components/benefitsTutorial/tutorialLogic";
import { makeSamplePlan } from "../data/samplePlan";
import type { Action } from "../domain/actions";
import { createEmptyWorkspace, DEFAULT_SCENARIO_BASE } from "../domain/defaults";
import { resolveScenario } from "../domain/scenario";
import type { RunRecord, SectionKey } from "../domain/types";
import { resolveBenefitLink } from "./benefitLink";
import { reducer, type StoreState } from "./reducer";

const items: { [K in SectionKey]: Plan[K][number] } = {
  accounts: { id: "item", type: "nonreg", balance: 100, bookValue: 80, assetMix: { equity: 1, bond: 0, cash: 0 } },
  assets: { id: "item", kind: "other", name: "Asset", value: 100, appreciationRate: 0 },
  debts: {
    id: "item",
    kind: "mortgage",
    balance: 100,
    rate: 0,
    termYears: 1,
    amortizationYears: 1,
    monthlyPayment: 10,
  },
  incomes: { id: "item", kind: "other", annualAmount: 100, startAge: 45, raiseRate: 0 },
  expenses: { id: "item", name: "Living", annualAmount: 100, startAge: 45, inflationRate: 0 },
  savingsPolicy: { id: "item", priority: 1, target: "tfsa" },
};
describe("workspace reducer", () => {
  it.each(Object.keys(items) as SectionKey[])(
    "adds, edits, and removes %s while preserving stable ids and prior state",
    (section) => {
      const initial: StoreState = { workspace: createEmptyWorkspace(), runs: [] };
      const added = reducer(initial, {
        type: "plan/addItem",
        section,
        item: items[section],
      } as Extract<Action, { type: "plan/addItem" }>);
      expect(initial.workspace.plan[section]).toEqual([]);
      const updated = reducer(added, {
        type: "plan/updateItem",
        section,
        id: "item",
        patch: { ...items[section], id: "changed" },
      } as Extract<Action, { type: "plan/updateItem" }>);
      expect(updated.workspace.plan[section][0]?.id).toBe("item");
      const removed = reducer(updated, { type: "plan/removeItem", section, id: "item" });
      expect(removed.workspace.plan[section]).toEqual([]);
      expect(added.workspace.plan[section]).toEqual([items[section]]);
    },
  );
  describe("benefitEstimates income links", () => {
    const cppInput = {
      birthYear: 1981,
      history: [],
      futureEarnings: { untilAge: 65, ratioOfYmpe: 1 },
      startAge: 65,
      wageGrowth: 0.03,
    };
    const oasInput = { birthYear: 1981, residenceYearsAt65: 40, livingInCanada: true, startAge: 65, cpi: 0.02 };
    const apply = {
      type: "plan/applyBenefitEstimates",
      cpp: {
        estimate: { input: cppInput },
        stream: { startAge: 65, annualAmount: 12_000, raiseRate: 0.02, name: "Estimated CPP" },
        target: { mode: "linked" },
      },
      oas: {
        estimate: { input: oasInput },
        stream: { startAge: 65, annualAmount: 9_000, raiseRate: 0.02 },
        target: { mode: "linked" },
      },
      newIncomeIds: { cpp: "income-cpp", oas: "income-oas" },
    } satisfies Parameters<typeof reducer>[1];
    const setup = (): StoreState => {
      const workspace = createEmptyWorkspace();
      workspace.plan.incomes = [
        { id: "cpp-1", kind: "cpp", annualAmount: 1, startAge: 65, raiseRate: 0 },
        { id: "oas-1", kind: "oas", annualAmount: 1, startAge: 65, raiseRate: 0 },
      ];
      workspace.plan.benefitEstimates = {
        cpp: { input: cppInput, incomeId: "cpp-1", historyEntryMode: "table" },
        oas: { input: oasInput, incomeId: "oas-1" },
      };
      return { workspace, runs: [] };
    };

    it("saves new inputs without changing streams and carries forward omitted links", () => {
      const state = setup();
      const initial = state.workspace.plan;
      const cpp = { input: { ...cppInput, startAge: 68 }, historyEntryMode: "quick" } as const;
      const saved = reducer(state, { type: "plan/saveBenefitEstimates", estimates: { cpp } }).workspace.plan;
      expect(saved.incomes).toBe(initial.incomes);
      expect(saved.benefitEstimates?.cpp).toEqual({ ...cpp, incomeId: "cpp-1" });
      expect(saved.benefitEstimates?.cpp?.input).not.toBe(cpp.input);
      expect(saved.benefitEstimates?.oas).toBe(initial.benefitEstimates?.oas);

      const replacement = { ...cpp, incomeId: "another-cpp" };
      const relinked = reducer(state, { type: "plan/saveBenefitEstimates", estimates: { cpp: replacement } });
      expect(relinked.workspace.plan.benefitEstimates?.cpp).toEqual(replacement);
      expect(relinked.workspace.plan.incomes).toBe(initial.incomes);
    });

    it("adds both streams for an unlinked plan and updates them on the next apply", () => {
      const state: StoreState = { workspace: createEmptyWorkspace(), runs: [] };
      const manualCpp = { id: "unlinked-cpp", kind: "cpp", annualAmount: 1, startAge: 64, raiseRate: 0 } as const;
      state.workspace.plan.incomes = [manualCpp];
      const applied = reducer(state, apply);
      const plan = applied.workspace.plan;
      const cpp = resolveBenefitLink(plan, "cpp");
      const oas = resolveBenefitLink(plan, "oas");
      expect(plan.incomes).toHaveLength(3);
      expect(plan.incomes[0]).toBe(manualCpp);
      expect(cpp).toEqual({ ...apply.cpp.stream, id: expect.stringMatching(/^income-/), kind: "cpp" });
      expect(oas).toEqual({ ...apply.oas.stream, id: expect.stringMatching(/^income-/), kind: "oas" });
      expect(plan.benefitEstimates?.cpp?.input).toEqual(cppInput);
      expect(plan.benefitEstimates?.oas?.input).toEqual(oasInput);
      expect(state.workspace.plan.incomes).toEqual([manualCpp]);

      const reapplied = reducer(applied, {
        ...apply,
        cpp: {
          ...apply.cpp,
          estimate: { input: { ...cppInput, startAge: 68 } },
          stream: { ...apply.cpp.stream, startAge: 68 },
        },
        oas: undefined,
      }).workspace.plan;
      expect(reapplied.incomes).toHaveLength(3);
      expect(resolveBenefitLink(reapplied, "cpp")).toEqual({ ...cpp, startAge: 68 });
      expect(resolveBenefitLink(reapplied, "oas")).toBe(oas);
    });

    it.each([false, true])("updates the sample streams in place with multiple CPP streams = %s", (multipleCpp) => {
      const plan = makeSamplePlan();
      if (multipleCpp) plan.incomes.push({ ...plan.incomes[1]!, id: "second-cpp", name: "Second CPP" });
      const workspace = { ...createEmptyWorkspace(), plan };
      const targetId = multipleCpp ? "second-cpp" : "cpp";
      const next = reducer(
        { workspace, runs: [] },
        {
          ...apply,
          cpp: { ...apply.cpp, target: defaultTarget(plan, "cpp", multipleCpp ? targetId : undefined) },
          oas: { ...apply.oas, target: defaultTarget(plan, "oas") },
        },
      ).workspace.plan;
      expect(next.incomes).toHaveLength(plan.incomes.length);
      expect(resolveBenefitLink(next, "cpp")).toMatchObject({ id: targetId, annualAmount: 12_000 });
      expect(resolveBenefitLink(next, "oas")).toMatchObject({ id: "oas", annualAmount: 9_000 });
      if (multipleCpp) expect(next.incomes.find(({ id }) => id === "cpp")).toBe(plan.incomes[1]);
    });

    it("zeros ineligible OAS in the same Apply as CPP and preserves the original OAS dates", () => {
      const state = setup();
      const plan = state.workspace.plan;
      const original = { ...plan.incomes[1]!, name: "My OAS", endAge: 67 };
      plan.incomes[1] = original;
      const input = { ...oasInput, residenceYearsAt65: 0, startAge: 70 };
      const next = reducer(state, {
        ...apply,
        oas: { estimate: { input }, target: { mode: "linked" } },
      }).workspace.plan;
      expect(resolveBenefitLink(next, "cpp")?.annualAmount).toBe(12_000);
      expect(resolveBenefitLink(next, "oas")).toEqual({ ...original, annualAmount: 0 });
      expect(next.benefitEstimates?.oas).toEqual({ input, incomeId: original.id });
      expect(plan.incomes[1]).toBe(original);
    });

    it.each([false, true])(
      "saves ineligible OAS inputs without creating a stream with an existing link = %s",
      (linked) => {
        const state = linked ? setup() : { workspace: createEmptyWorkspace(), runs: [] };
        const plan = state.workspace.plan;
        const input = { ...oasInput, residenceYearsAt65: 0 };
        const next = reducer(state, {
          type: "plan/applyBenefitEstimates",
          oas: { estimate: { input, incomeId: plan.benefitEstimates?.oas?.incomeId }, target: { mode: "new" } },
          newIncomeIds: {},
        }).workspace.plan;
        expect(next.incomes).toBe(plan.incomes);
        expect(next.benefitEstimates?.oas).toEqual({ input });
      },
    );

    it("updates only the estimate fields on linked streams and preserves custom stream fields", () => {
      const state = setup();
      const original = { ...state.workspace.plan.incomes[0]!, name: "Retirement income", endAge: 88 };
      state.workspace.plan.incomes[0] = original;
      const cpp = {
        ...apply.cpp,
        estimate: { input: { ...cppInput, startAge: 68 }, incomeId: "old-draft-id" },
        stream: { startAge: 68, annualAmount: 14_000, raiseRate: 0.03, name: "Ignored for existing stream" },
      };
      const next = reducer(state, { ...apply, cpp, oas: undefined }).workspace.plan;
      expect(next.incomes).toHaveLength(2);
      expect(next.incomes[0]).toEqual({ ...original, startAge: 68, annualAmount: 14_000, raiseRate: 0.03 });
      expect(next.incomes[1]).toBe(state.workspace.plan.incomes[1]);
      expect(next.benefitEstimates?.cpp).toEqual({ input: cpp.estimate.input, incomeId: "cpp-1" });
      expect(next.benefitEstimates?.oas).toBe(state.workspace.plan.benefitEstimates?.oas);
      expect(original).toMatchObject({ startAge: 65, annualAmount: 1, raiseRate: 0 });
    });

    it("clears an end age that would precede the new start age", () => {
      const state = setup();
      const plan = state.workspace.plan;
      plan.incomes[0] = { ...plan.incomes[0]!, endAge: 67 };
      const cpp = {
        estimate: { input: { ...cppInput, startAge: 68 } },
        stream: { ...apply.cpp.stream, startAge: 68 },
        target: { mode: "existing", incomeId: "cpp-1" } as const,
      };
      const next = reducer(state, { ...apply, cpp, oas: undefined }).workspace.plan;
      expect(resolveBenefitLink(next, "cpp")).toMatchObject({ id: "cpp-1", startAge: 68 });
      expect(resolveBenefitLink(next, "cpp")).not.toHaveProperty("endAge");
      expect(plan.incomes[0]?.endAge).toBe(67);
    });

    it.each([
      ["dangling", "linked"],
      ["wrong-kind", "linked"],
      ["duplicate same kind", "linked"],
      ["duplicate mixed kinds", "linked"],
      ["dangling", "existing"],
      ["wrong-kind", "existing"],
      ["duplicate mixed kinds", "existing"],
    ] as const)("creates a new stream for a %s %s target without editing any existing incomes", (invalidLink, mode) => {
      const state = setup();
      const plan = state.workspace.plan;
      const original = plan.incomes[0]!;
      if (invalidLink === "dangling") plan.incomes.shift();
      else if (invalidLink === "wrong-kind") plan.incomes[0] = { ...original, kind: "other" };
      else plan.incomes.push({ ...original, kind: invalidLink === "duplicate same kind" ? "cpp" : "other" });
      const target = mode === "linked" ? { mode } : { mode, incomeId: original.id };
      const next = reducer(state, { ...apply, cpp: { ...apply.cpp, target }, oas: undefined }).workspace.plan;
      expect(next.incomes.slice(0, -1)).toEqual(plan.incomes);
      expect(next.incomes).toHaveLength(plan.incomes.length + 1);
      expect(resolveBenefitLink(next, "cpp")).toBe(next.incomes.at(-1));
      expect(resolveBenefitLink(next, "cpp")?.id).not.toBe("cpp-1");
      expect(next.benefitEstimates?.oas).toBe(plan.benefitEstimates?.oas);
    });

    it("keeps applied stream IDs unique even when generated candidates collide", () => {
      const state: StoreState = { workspace: createEmptyWorkspace(), runs: [] };
      state.workspace.plan.incomes = [{ ...items.incomes, id: "income-test" }];
      const next = reducer(state, { ...apply, newIncomeIds: { cpp: "income-test", oas: "income-test" } });
      expect(next.workspace.plan.incomes.map((income) => income.id)).toEqual([
        "income-test",
        "income-test-2",
        "income-test-3",
      ]);
    });

    it("clears only the removed income's link and keeps the saved inputs", () => {
      const state = setup();
      const next = reducer(state, { type: "plan/removeItem", section: "incomes", id: "cpp-1" });
      expect(next.workspace.plan.benefitEstimates?.cpp).toEqual({ input: cppInput, historyEntryMode: "table" });
      expect(next.workspace.plan.benefitEstimates?.oas).toEqual({ input: oasInput, incomeId: "oas-1" });
      expect(state.workspace.plan.benefitEstimates?.cpp?.incomeId).toBe("cpp-1");
    });

    it("leaves the plan identical when an unlinked income, or another section's item, is removed", () => {
      const state = setup();
      state.workspace.plan.incomes.push({ id: "other", kind: "other", annualAmount: 1, startAge: 65, raiseRate: 0 });
      const next = reducer(state, { type: "plan/removeItem", section: "incomes", id: "other" });
      expect(next.workspace.plan.benefitEstimates).toBe(state.workspace.plan.benefitEstimates);
      state.workspace.plan.expenses.push({ id: "cpp-1", annualAmount: 1, startAge: 65, inflationRate: 0 });
      const expense = reducer(state, { type: "plan/removeItem", section: "expenses", id: "cpp-1" });
      expect(expense.workspace.plan.benefitEstimates?.cpp?.incomeId).toBe("cpp-1");
    });

    it("clears the link, keeping inputs, when an edit changes the income's kind away from the benefit", () => {
      const state = setup();
      const next = reducer(state, {
        type: "plan/updateItem",
        section: "incomes",
        id: "cpp-1",
        patch: { kind: "other" },
      });
      expect(next.workspace.plan.benefitEstimates?.cpp).toEqual({ input: cppInput, historyEntryMode: "table" });
      expect(next.workspace.plan.benefitEstimates?.oas?.incomeId).toBe("oas-1");
      expect(state.workspace.plan.benefitEstimates?.cpp?.incomeId).toBe("cpp-1");
    });

    it("keeps links on edits that leave the kind alone, and on unrelated incomes", () => {
      const state = setup();
      state.workspace.plan.incomes.push({ id: "other", kind: "other", annualAmount: 1, startAge: 65, raiseRate: 0 });
      const same = reducer(state, {
        type: "plan/updateItem",
        section: "incomes",
        id: "cpp-1",
        patch: { annualAmount: 9 },
      });
      expect(same.workspace.plan.benefitEstimates).toBe(state.workspace.plan.benefitEstimates);
      const unrelated = reducer(state, {
        type: "plan/updateItem",
        section: "incomes",
        id: "other",
        patch: { kind: "employment" },
      });
      expect(unrelated.workspace.plan.benefitEstimates).toBe(state.workspace.plan.benefitEstimates);
    });

    it("keeps duplicate-ID link metadata on unrelated edits and clears it when the matching incomes are removed", () => {
      const state = setup();
      state.workspace.plan.incomes.push({ id: "cpp-1", kind: "other", annualAmount: 2, startAge: 65, raiseRate: 0 });
      const updated = reducer(state, {
        type: "plan/updateItem",
        section: "incomes",
        id: "oas-1",
        patch: { annualAmount: 3 },
      });
      expect(updated.workspace.plan.benefitEstimates).toBe(state.workspace.plan.benefitEstimates);

      const removed = reducer(updated, { type: "plan/removeItem", section: "incomes", id: "cpp-1" });
      expect(removed.workspace.plan.incomes.map(({ id }) => id)).toEqual(["oas-1"]);
      expect(removed.workspace.plan.benefitEstimates?.cpp).toEqual({ input: cppInput, historyEntryMode: "table" });
      expect(removed.workspace.plan.benefitEstimates?.oas?.incomeId).toBe("oas-1");
    });

    it("is a no-op for plans without benefitEstimates", () => {
      const state: StoreState = { workspace: createEmptyWorkspace(), runs: [] };
      const added = reducer(state, { type: "plan/addItem", section: "incomes", item: items.incomes });
      const removed = reducer(added, { type: "plan/removeItem", section: "incomes", id: "item" });
      expect(removed.workspace.plan.benefitEstimates).toBeUndefined();
    });
  });
  it("retains optional ACB verbatim and supports clearing it", () => {
    let state: StoreState = { workspace: createEmptyWorkspace(), runs: [] };
    state = reducer(state, { type: "plan/addItem", section: "accounts", item: items.accounts });
    expect(state.workspace.plan.accounts[0]?.bookValue).toBe(80);
    state = reducer(state, {
      type: "plan/updateItem",
      section: "accounts",
      id: "item",
      patch: { bookValue: undefined },
    });
    expect(state.workspace.plan.accounts[0]?.bookValue).toBeUndefined();
  });
  it("stores and clears hidden projection columns on the workspace", () => {
    let state: StoreState = { workspace: createEmptyWorkspace(), runs: [] };
    state = reducer(state, {
      type: "projection/setHiddenColumns",
      hiddenColumnIds: ["income.employment", "tax.total"],
    });
    expect(state.workspace.hiddenProjectionColumns).toEqual(["income.employment", "tax.total"]);
    // Clearing restores the DEFAULT: the field's absence (all columns visible).
    state = reducer(state, { type: "projection/setHiddenColumns", hiddenColumnIds: null });
    expect("hiddenProjectionColumns" in state.workspace).toBe(false);
  });
  it("stores and clears projection scenario and run-summary preferences", () => {
    let state: StoreState = { workspace: createEmptyWorkspace(), runs: [] };
    state = reducer(state, { type: "projection/setScenarioId", scenarioId: "scenario-a" });
    state = reducer(state, { type: "projection/setRunSummaryCollapsed", collapsed: true });
    expect(state.workspace).toMatchObject({ projectionScenarioId: "scenario-a", projectionRunSummaryCollapsed: true });
    state = reducer(state, { type: "projection/setScenarioId", scenarioId: "" });
    expect(state.workspace.projectionScenarioId).toBe("");
    state = reducer(state, { type: "projection/setScenarioId", scenarioId: null });
    state = reducer(state, { type: "projection/setRunSummaryCollapsed", collapsed: null });
    expect("projectionScenarioId" in state.workspace).toBe(false);
    expect("projectionRunSummaryCollapsed" in state.workspace).toBe(false);
  });
  it("stores and clears the projection tab and Sankey range independently of table and chart preferences", () => {
    let state: StoreState = { workspace: createEmptyWorkspace(), runs: [] };
    state = reducer(state, { type: "projection/setActiveTab", tab: "cashflow" });
    state = reducer(state, { type: "projection/setSankeyRange", range: { startYear: 2030, endYear: 2040 } });
    state = reducer(state, { type: "projection/setHiddenColumns", hiddenColumnIds: ["tax.total"] });
    state = reducer(state, { type: "projection/setHiddenCharts", hiddenChartIds: ["tax"] });
    expect(state.workspace).toMatchObject({
      projectionActiveTab: "cashflow",
      projectionSankeyRange: { startYear: 2030, endYear: 2040 },
      hiddenProjectionColumns: ["tax.total"],
      hiddenProjectionCharts: ["tax"],
    });
    state = reducer(state, { type: "projection/setSankeyRange", range: { startYear: 2031, endYear: 2032 } });
    expect(state.workspace.hiddenProjectionColumns).toEqual(["tax.total"]);
    expect(state.workspace.hiddenProjectionCharts).toEqual(["tax"]);
    state = reducer(state, { type: "projection/setActiveTab", tab: null });
    state = reducer(state, { type: "projection/setSankeyRange", range: null });
    expect("projectionActiveTab" in state.workspace).toBe(false);
    expect("projectionSankeyRange" in state.workspace).toBe(false);
    expect(state.workspace.hiddenProjectionColumns).toEqual(["tax.total"]);
    expect(state.workspace.hiddenProjectionCharts).toEqual(["tax"]);
  });
  it("returns the selected projection to baseline when that scenario is removed", () => {
    const workspace = createEmptyWorkspace();
    const delta = {
      id: "chosen",
      name: "Chosen",
      basePlanId: "plan",
      simMode: "deterministic" as const,
      overrides: {},
    };
    workspace.scenarios = [delta];
    workspace.projectionScenarioId = delta.id;
    const state = reducer({ workspace, runs: [] }, { type: "scenario/remove", delta });
    expect(state.workspace.scenarios).toEqual([]);
    expect(state.workspace.projectionScenarioId).toBe("");
  });
  it("clears every generated run while preserving the complete workspace", () => {
    const workspace = createEmptyWorkspace();
    workspace.scenarios = [{ id: "s", name: "S", basePlanId: "p", simMode: "deterministic", overrides: {} }];
    workspace.projectionScenarioId = "s";
    workspace.hiddenProjectionCharts = ["tax"];
    const record: RunRecord = {
      id: "run",
      planId: "p",
      scenarioId: "s",
      scenario: resolveScenario(workspace.scenarios[0]!, workspace.baseScenario!),
      result: { years: [], summary: { success: true, finalNetWorth: 1 } },
      createdAt: "now",
    };
    const before = reducer({ workspace, runs: [record] }, { type: "projection/setScenarioId", scenarioId: "s" });
    const after = reducer(before, { type: "run/reset" });
    expect(after.runs).toEqual([]);
    expect(after.workspace).toEqual(before.workspace);
    expect(after.workspace).toMatchObject({
      projectionScenarioId: "s",
      hiddenProjectionCharts: ["tax"],
      scenarios: [{ id: "s" }],
    });
  });
  it("keeps the newest twenty immutable run snapshots and clears runs on workspace replacement", () => {
    let state: StoreState = { workspace: createEmptyWorkspace(), runs: [] };
    let last!: RunRecord;
    for (let i = 0; i < 22; i++) {
      last = {
        id: String(i),
        planId: "p",
        scenarioId: null,
        scenario: resolveScenario(null, DEFAULT_SCENARIO_BASE),
        result: { years: [], summary: { success: true, finalNetWorth: i } },
        createdAt: String(i),
      };
      state = reducer(state, { type: "run/store", record: last });
    }
    expect(state.runs).toHaveLength(20);
    expect(state.runs[0]?.id).toBe("2");
    last.result.summary.finalNetWorth = -1;
    expect(state.runs.at(-1)?.result.summary.finalNetWorth).toBe(21);
    expect(Object.isFrozen(state.runs.at(-1)?.result.summary)).toBe(true);
    state = reducer(state, { type: "workspace/loaded", workspace: createEmptyWorkspace() });
    expect(state.runs).toEqual([]);
  });
});
