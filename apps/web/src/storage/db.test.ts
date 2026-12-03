import { describe, expect, it } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { createStorageProvider } from "./db";
import { makeSampleWorkspace } from "../data/samplePlan";
import { buildPlanFile, parsePlanFile } from "./exportImport";
import { resolveBenefitLink } from "../store/benefitLink";
import type { CppEstimateInput } from "@retire-plan/engine";

describe("IndexedDB-backed provider", () => {
  it("persists projection settings locally and preserves them in an exported/imported PlanFile", async () => {
    const factory = new IDBFactory();
    const savedAt = "2026-03-01T00:00:00.000Z";
    const workspace = makeSampleWorkspace({ id: "prefs-idb", name: "Saved preferences", updatedAt: savedAt });
    workspace.projectionScenarioId = "sample";
    workspace.projectionRunSummaryCollapsed = true;
    workspace.projectionSankeyShowAccounts = false;
    workspace.hiddenProjectionColumns = ["tax.total"];
    workspace.hiddenProjectionCharts = ["net-worth"];
    workspace.baseScenario = {
      simMode: "montecarlo",
      retirementAge: 63,
      returnAssumptions: { equity: 0.05, bond: 0.02, cash: 0 },
      withdrawalOrder: ["tfsa", "nonreg", "rrsp"],
      mcConfig: { runs: 750, stdDev: { equity: 0.17, bond: 0.06, cash: 0.01 }, seed: 4_321 },
      benefits: { cpp: true, oas: false, gis: false },
      withdrawalStrategy: "tax-minimizing",
    };
    const provider = createStorageProvider(factory, { now: () => savedAt });
    await provider.save(workspace);

    const reloaded = await createStorageProvider(factory, { now: () => savedAt }).load();
    expect(reloaded.kind).toBe("loaded");
    if (reloaded.kind !== "loaded") return;
    expect(reloaded.workspace).toMatchObject({
      projectionScenarioId: "sample",
      projectionRunSummaryCollapsed: true,
      projectionSankeyShowAccounts: false,
      hiddenProjectionColumns: ["tax.total"],
      hiddenProjectionCharts: ["net-worth"],
      baseScenario: workspace.baseScenario,
    });

    const imported = parsePlanFile(JSON.parse(JSON.stringify(buildPlanFile(reloaded.workspace))));
    expect(imported.ok).toBe(true);
    if (imported.ok) expect(buildPlanFile(imported.workspace)).toEqual(buildPlanFile(workspace));
  });

  it("commits writes, reloads through a second provider and retains only three backups", async () => {
    const factory = new IDBFactory();
    let tick = 0;
    const provider = createStorageProvider(factory, { now: () => new Date(1700000000000 + tick++).toISOString() });
    expect((await provider.load()).kind).toBe("fresh");
    for (let i = 1; i <= 4; i++) {
      await provider.save(makeSampleWorkspace({ id: "idb-test", name: `Saved ${i}` }));
      await provider.snapshot("test");
    }
    const reloaded = await createStorageProvider(factory).load();
    expect(reloaded.kind).toBe("loaded");
    if (reloaded.kind !== "recoverable") expect(reloaded.workspace.meta?.name).toBe("Saved 4");
    expect((await provider.restore())?.meta?.name).toBe("Saved 4");
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = factory.open("retire-plan");
      request.onsuccess = () => resolve(request.result);
    });
    const count = await new Promise<number>((resolve) => {
      const request = db.transaction("backups").objectStore("backups").count();
      request.onsuccess = () => resolve(request.result);
    });
    expect(count).toBe(3);
    expect(db.objectStoreNames.contains("workspace")).toBe(true);
    db.close();
  });

  describe("benefitEstimates persistence", () => {
    const cppInput = {
      birthYear: 1981,
      history: [{ year: 2020, pensionableEarnings: 50000 }],
      futureEarnings: { untilAge: 65, annual: 80000 },
      startAge: 65,
      wageGrowth: 0.03,
    };
    const oasInput = { birthYear: 1981, residenceYearsAt65: 40, livingInCanada: true, startAge: 65, cpi: 0.02 };

    async function writeRow(factory: IDBFactory, row: unknown): Promise<void> {
      const db = await new Promise<IDBDatabase>((resolve) => {
        const request = factory.open("retire-plan");
        request.onsuccess = () => resolve(request.result);
      });
      await new Promise<void>((resolve) => {
        const tx = db.transaction("workspace", "readwrite");
        tx.objectStore("workspace").put(row, "singleton");
        tx.oncomplete = () => resolve();
      });
      db.close();
    }

    it("loads a v2 singleton row with benefitEstimates absent", async () => {
      const factory = new IDBFactory();
      const workspace = makeSampleWorkspace({ id: "v2-row", name: "Old", updatedAt: "2026-01-01T00:00:00.000Z" });
      await createStorageProvider(factory).save(workspace);
      await writeRow(factory, {
        singleton: "singleton",
        schemaVersion: 2,
        workspace: JSON.parse(JSON.stringify(workspace)),
      });
      const loaded = await createStorageProvider(factory).load();
      expect(loaded.kind).toBe("loaded");
      if (loaded.kind === "loaded") expect(loaded.workspace.plan.benefitEstimates).toBeUndefined();
    });

    it("reloads both estimates and their income links through a second provider", async () => {
      const factory = new IDBFactory();
      const workspace = makeSampleWorkspace({ id: "v3-row", name: "New", updatedAt: "2026-01-01T00:00:00.000Z" });
      workspace.plan.incomes.push(
        { id: "cpp-link", kind: "cpp", annualAmount: 12000, startAge: 65, raiseRate: 0 },
        { id: "oas-link", kind: "oas", annualAmount: 8000, startAge: 65, raiseRate: 0 },
      );
      workspace.plan.benefitEstimates = {
        cpp: { input: cppInput, incomeId: "cpp-link", historyEntryMode: "quick", annualAsOfYear: 2026 },
        oas: { input: oasInput, incomeId: "oas-link" },
      };
      await createStorageProvider(factory).save(workspace);
      const loaded = await createStorageProvider(factory).load();
      expect(loaded.kind).toBe("loaded");
      if (loaded.kind !== "loaded") return;
      expect(loaded.workspace.plan.benefitEstimates).toEqual(workspace.plan.benefitEstimates);
      expect(resolveBenefitLink(loaded.workspace.plan, "cpp")?.id).toBe("cpp-link");
      expect(resolveBenefitLink(loaded.workspace.plan, "oas")?.id).toBe("oas-link");
    });

    it("rejects sparse history and childRearing arrays before writing", async () => {
      const factory = new IDBFactory();
      const provider = createStorageProvider(factory);
      const sparseInputs: CppEstimateInput[] = [
        { ...cppInput, history: new Array(1) },
        { ...cppInput, childRearing: new Array(1) },
      ];
      for (const input of sparseInputs) {
        const workspace = makeSampleWorkspace({ id: "sparse", name: "Sparse" });
        workspace.plan.benefitEstimates = { cpp: { input } };
        await expect(provider.save(workspace)).rejects.toThrow(/Refused to save an invalid workspace/);
      }
      expect((await provider.load()).kind).toBe("fresh");
    });
  });
});
