import { describe, expect, it } from "vitest";
import type { Workspace } from "../domain/types";
import { createRowBackedStorageProvider, startFresh, WorkspaceConflictError } from "./core";
import { createMemoryRowDb } from "./memory";
import { buildPlanFile, parsePlanFile } from "./exportImport";
import { makeSampleWorkspace } from "../data/samplePlan";
import { SCHEMA_VERSION } from "./schema";

const TICKS = [
  "2026-01-01T00:00:00.000Z",
  "2026-01-01T00:01:00.000Z",
  "2026-01-01T00:02:00.000Z",
  "2026-01-01T00:03:00.000Z",
];
const nowAt = (i: number) => () => TICKS[i]!;

const ws = (name: string, id = `${name}-plan`): Workspace => makeSampleWorkspace({ id, name, updatedAt: TICKS[0]! });

/** Fresh provider + its seam, so tests can assert on RAW rows (no private poking). */
function buildHarness(options: Parameters<typeof createMemoryRowDb>[number] = {}) {
  const rowDb = createMemoryRowDb(options);
  return { rowDb, provider: createRowBackedStorageProvider(rowDb, { now: options.now ?? nowAt(0) }) };
}

describe("fresh + loaded + safe save", () => {
  it("returns a fresh empty workspace on a clean DB", async () => {
    const { provider } = buildHarness();
    const outcome = await provider.load();
    expect(outcome.kind).toBe("fresh");
    if (outcome.kind === "fresh") {
      expect(outcome.workspace.meta).toBeNull();
      expect(outcome.workspace.scenarios).toEqual([]);
    }
  });

  it("roundtrips save→load; stamps a meta COPY, never mutating the input", async () => {
    const { provider } = buildHarness({ now: nowAt(1) });
    const input = ws("Mine");
    await provider.save(input);
    const outcome = await provider.load();
    expect(outcome.kind).toBe("loaded");
    if (outcome.kind === "loaded") {
      expect(outcome.workspace.meta?.name).toBe("Mine");
      expect(outcome.workspace.meta?.updatedAt).toBe(TICKS[1]!);
    }
    expect(input.meta?.updatedAt).toBe(TICKS[0]!); // frozen-safe
  });

  it("loads an older local workspace and writes its migrated employment setup back", async () => {
    const workspace = ws("Older plan");
    const job = workspace.plan.incomes.find((income) => income.kind === "employment")!;
    Object.assign(job, { employerContributionRate: 0.05 });
    const { provider } = buildHarness({
      seedWorkspaceRow: { singleton: "singleton", schemaVersion: 1, workspace },
      seedBackupRows: [{ createdAt: TICKS[0]!, workspace }],
    });
    const result = await provider.load();
    if (result.kind !== "loaded") throw new Error("expected loaded");
    expect(result.workspace.plan.incomes.find((income) => income.id === job.id)).toMatchObject({
      employmentContribution: {
        accountId: workspace.plan.accounts.find((account) => account.type === "rrsp")?.id,
        personal: { mode: "fixed", value: 0 },
        company: { mode: "salary-percent", value: 0.05 },
      },
    });
    expect((await provider.restore())?.plan).toEqual(result.workspace.plan);
    await provider.save(result.workspace);
    expect(await provider.load()).toMatchObject({ kind: "loaded", workspace: { plan: result.workspace.plan } });
  });

  it("save() with meta null keeps it null (unterminated-workspace contract)", async () => {
    const { provider } = buildHarness();
    const bare: Workspace = { meta: null, plan: makeSampleWorkspace().plan, scenarios: [] };
    await provider.save(bare);
    const outcome = await provider.load();
    if (outcome.kind !== "loaded") throw new Error("expected loaded");
    expect(outcome.workspace.meta).toBeNull();
  });

  it("REFUSES invalid workspaces and keeps the previous row intact (safe error)", async () => {
    const { provider } = buildHarness({ now: nowAt(1) });
    await provider.save(ws("Good"));
    const bad = ws("Bad");
    bad.plan.accounts[0]!.balance = -1;
    await expect(provider.save(bad)).rejects.toThrow(/Refused to save/);
    const outcome = await provider.load();
    if (outcome.kind !== "loaded") throw new Error("previous row must survive");
    expect(outcome.workspace.meta?.name).toBe("Good");
  });

  it("refuses to overwrite a workspace row saved by a NEWER app version", async () => {
    const { provider } = buildHarness({
      seedWorkspaceRow: {
        singleton: "singleton",
        schemaVersion: 9999,
        workspace: makeSampleWorkspace(),
      },
    });
    expect((await provider.load()).kind).toBe("recoverable"); // never guessed at
    await expect(provider.save(ws("Attempt"))).rejects.toThrow(/newer RetirePlan/);
  });
});

describe("snapshot FIFO cap 3", () => {
  it("keeps the 3 newest backups and evicts the oldest", async () => {
    const { provider, rowDb } = buildHarness({ now: nowAt(0) });
    await provider.save(ws("One", "plan1"));
    await provider.snapshot("r1");
    const provider2 = createRowBackedStorageProvider(rowDb, { now: nowAt(1) });
    await provider2.snapshot("r2");
    const provider3 = createRowBackedStorageProvider(rowDb, { now: nowAt(2) });
    await provider3.snapshot("r3");
    const provider4 = createRowBackedStorageProvider(rowDb, { now: nowAt(3) });
    await provider4.snapshot("r4");

    const backups = await rowDb.getBackupRows();
    expect(backups).toHaveLength(3);
    expect(backups.map((b) => b.createdAt).sort()).toEqual([TICKS[1]!, TICKS[2]!, TICKS[3]!]);
  });

  it("restore() returns the newest VALID backup; corrupt backups skipped, not served/deleted", async () => {
    const { provider } = buildHarness({
      now: nowAt(0),
      seedBackupRows: [
        { createdAt: "2025-12-01T00:00:00.000Z", workspace: { corrupted: true } },
        { createdAt: "2025-12-02T00:00:00.000Z", workspace: ws("Older valid", "old") },
        { createdAt: "2025-12-03T00:00:00.000Z", workspace: ws("Newest valid", "new") },
      ],
    });
    const restored = await provider.restore();
    expect(restored?.meta?.name).toBe("Newest valid");
  });
});

describe("corrupt-row recovery ladder (never destroys data)", () => {
  it("keeps the raw corrupt row IN PLACE and offers the newest valid backup", async () => {
    const corrupt = { schemaVersion: 1, workspace: { meta: null, half: "written" } };
    const { provider, rowDb } = buildHarness({
      seedWorkspaceRow: corrupt,
      seedBackupRows: [{ createdAt: "2025-12-01T00:00:00.000Z", workspace: ws("Backup", "b1") }],
    });
    const outcome = await provider.load();
    expect(outcome.kind).toBe("recoverable");
    if (outcome.kind === "recoverable") expect(outcome.offered?.meta?.name).toBe("Backup");

    const rawAfterLoad = await rowDb.getWorkspaceRow();
    expect(rawAfterLoad).toBe(corrupt); // same object — load never mutated/wiped
  });

  it("a recoverable load with NO backup still offers nothing (no auto-wipe anywhere)", async () => {
    const { provider, rowDb } = buildHarness({
      seedWorkspaceRow: { junk: "row" },
    });
    const outcome = await provider.load();
    expect(outcome).toEqual({ kind: "recoverable", offered: null });
    expect(await rowDb.getWorkspaceRow()).toEqual({ junk: "row" });
  });
});

describe("start-fresh writes a backup BEFORE clearing", () => {
  it("snapshots the corrupt row first, then lands the fresh workspace loadably", async () => {
    const corrupt = { schemaVersion: 1, workspace: { meta: null, half: "written" } };
    const { provider, rowDb } = buildHarness({ now: nowAt(0), seedWorkspaceRow: corrupt });
    await startFresh(provider, makeSampleWorkspace({ name: "Fresh", id: "fresh" }));

    const outcome = await provider.load();
    expect(outcome.kind).toBe("loaded");
    if (outcome.kind === "loaded") expect(outcome.workspace.meta?.name).toBe("Fresh");

    // The corrupt row content is preserved as a reachable backup:
    const backups = await rowDb.getBackupRows();
    const hadCorrupt = backups.some((b) => (b.workspace as { half?: string }).half === "written");
    expect(hadCorrupt).toBe(true);
    // restore() refuses to serve the corrupt snapshot — and it is the only one:
    const restored = await provider.restore();
    expect(restored).toBeNull();
  });
});

describe("persisted-row export roundtrip", () => {
  it("a loaded workspace re-exports the same PlanFile JSON", async () => {
    const { provider } = buildHarness({ now: nowAt(1) });
    const original = ws("Loop");
    await provider.save(original);
    const loaded = await provider.load();
    if (loaded.kind !== "loaded") throw new Error("expected loaded");

    const written = buildPlanFile(original);
    const exported = buildPlanFile(loaded.workspace);
    // updatedAt differs only by the save-time stamp:
    expect(exported.plans[0]?.meta?.updatedAt).toBe(TICKS[1]!);
    expect(exported.plans[0]?.plan).toEqual(written.plans[0]?.plan);
    const parsed = parsePlanFile(JSON.parse(JSON.stringify(exported)));
    expect(parsed.ok).toBe(true);
  });
});

it("restores the latest insertion and evicts the oldest when backup timestamps tie", async () => {
  const { provider, rowDb } = buildHarness({ now: nowAt(0) });
  for (const name of ["One", "Two", "Three", "Four"]) {
    await provider.save(ws(name));
    await provider.snapshot("same-clock-tick");
  }
  expect((await provider.restore())?.meta?.name).toBe("Four");
  const retained = await rowDb.getBackupRows();
  expect(retained.map((row) => (row.workspace as Workspace).meta?.name)).toEqual(["Two", "Three", "Four"]);
});

describe("comparison preferences", () => {
  it("round-trips Compare tab and a pruned selection in both local storage and plan files", async () => {
    const workspace = ws("Compare plan");
    const first = workspace.scenarios[0]!;
    workspace.scenarios.push(
      { ...first, id: "another-scenario" },
      { ...first, id: "third-scenario" },
      { ...first, id: "foreign", basePlanId: "somewhere-else" },
    );
    workspace.projectionActiveTab = "compare";
    workspace.projectionComparisonActiveTab = "cashflow";
    workspace.projectionComparison = {
      baselineId: first.id,
      alternativeIds: [first.id, "", "", "dangling", "foreign", "another-scenario", "third-scenario"],
    };
    const expected = {
      projectionActiveTab: "compare",
      projectionComparisonActiveTab: "cashflow",
      projectionComparison: { baselineId: first.id, alternativeIds: ["", "another-scenario"] },
    };
    const { provider } = buildHarness();
    await provider.save(workspace);
    expect(await provider.load()).toMatchObject({ kind: "loaded", workspace: expected });
    const file = buildPlanFile(workspace);
    expect(file).toMatchObject(expected);
    expect(file).not.toHaveProperty("runs");
    expect(file).not.toHaveProperty("comparisonRun");
    expect(parsePlanFile(file)).toMatchObject({ ok: true, workspace: expected });
    expect(
      parsePlanFile({
        ...file,
        projectionComparison: { baselineId: "missing", alternativeIds: ["", first.id, "dangling", first.id] },
      }),
    ).toMatchObject({
      ok: true,
      workspace: {
        projectionComparison: { baselineId: "", alternativeIds: [first.id] },
      },
    });
  });

  it("keeps legacy Compare preferences optional and keeps unsaved scenario IDs usable after export", () => {
    const workspace = ws("Compare plan");
    const legacy = parsePlanFile(buildPlanFile(workspace));
    expect(legacy.ok && legacy.workspace.projectionComparison).toBeUndefined();

    workspace.meta = null;
    workspace.scenarios = [{ ...workspace.scenarios[0]!, basePlanId: "unsaved" }];
    workspace.projectionComparison = { baselineId: "", alternativeIds: [workspace.scenarios[0]!.id] };
    const file = buildPlanFile(workspace, { makeId: () => "new-plan", now: nowAt(0) });
    expect(file.scenarios[0]?.basePlanId).toBe("new-plan");
    const oldExport = { ...file, scenarios: [{ ...file.scenarios[0]!, basePlanId: "unsaved" }] };
    expect(parsePlanFile(oldExport)).toMatchObject({
      ok: true,
      workspace: {
        scenarios: [{ basePlanId: "new-plan" }],
        projectionComparison: workspace.projectionComparison,
      },
    });
    expect(workspace.scenarios[0]?.basePlanId).toBe("unsaved");
  });
});

describe("cross-tab revisions", () => {
  /** Two providers standing in for two tabs that share one persisted row. */
  function twoTabs(seed: Parameters<typeof createMemoryRowDb>[0] = {}) {
    const rowDb = createMemoryRowDb(seed);
    return {
      rowDb,
      tabA: createRowBackedStorageProvider(rowDb, { now: nowAt(1) }),
      tabB: createRowBackedStorageProvider(rowDb, { now: nowAt(2) }),
    };
  }

  it("refuses a save from a tab that loaded an older revision and keeps the newer row", async () => {
    const { rowDb, tabA, tabB } = twoTabs();
    await tabA.save(ws("Base"));
    expect(await tabA.load()).toMatchObject({ kind: "loaded" });
    expect(await tabB.load()).toMatchObject({ kind: "loaded" });

    await tabB.save(ws("Imported"));
    const stale = tabA.save(ws("Stale edit"));
    await expect(stale).rejects.toBeInstanceOf(WorkspaceConflictError);
    await expect(stale).rejects.toMatchObject({ expectedRevision: 1, storedRevision: 2 });

    expect(await rowDb.getWorkspaceRow()).toMatchObject({ revision: 2, workspace: { meta: { name: "Imported" } } });
    expect(await tabA.load()).toMatchObject({ kind: "loaded", workspace: { meta: { name: "Imported" } } });
    await tabA.save(ws("After reload"));
    expect(await rowDb.getWorkspaceRow()).toMatchObject({ revision: 3, workspace: { meta: { name: "After reload" } } });
  });

  it("lets exactly one of two stale tabs commit when both save at once", async () => {
    const { tabA, tabB } = twoTabs();
    await tabA.load();
    await tabB.load();
    const results = await Promise.allSettled([tabA.save(ws("A")), tabB.save(ws("B"))]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
    expect(rejected?.reason).toBeInstanceOf(WorkspaceConflictError);
  });

  it("counts a legacy row without a revision as revision 0 and increments on every save", async () => {
    const { rowDb, tabA, tabB } = twoTabs({ seedWorkspaceRow: { schemaVersion: 1, workspace: ws("Legacy") } });
    await tabA.load();
    await tabB.load();
    await tabA.save(ws("Upgrade"));
    expect(await rowDb.getWorkspaceRow()).toMatchObject({ revision: 1 });
    await expect(tabB.save(ws("Late"))).rejects.toMatchObject({ expectedRevision: 0, storedRevision: 1 });

    await tabA.save(ws("Second"));
    await tabA.save(ws("Third"));
    expect(await rowDb.getWorkspaceRow()).toMatchObject({ revision: 3, workspace: { meta: { name: "Third" } } });
  });

  it("a tab that never loaded adopts the stored revision on its first save", async () => {
    const { rowDb, tabA, tabB } = twoTabs();
    await tabA.save(ws("First"));
    await tabB.save(ws("Adopted"));
    expect(await rowDb.getWorkspaceRow()).toMatchObject({ revision: 2, workspace: { meta: { name: "Adopted" } } });
  });

  it("a recoverable load still records the revision, so recovery saves are checked too", async () => {
    const corrupt = { singleton: "singleton", schemaVersion: 1, revision: 4, workspace: { half: "written" } };
    const { rowDb, tabA, tabB } = twoTabs({ seedWorkspaceRow: corrupt });
    expect((await tabA.load()).kind).toBe("recoverable");
    await tabB.save(ws("Other tab"));
    await expect(tabA.save(ws("Recovered"))).rejects.toBeInstanceOf(WorkspaceConflictError);
    expect(await rowDb.getWorkspaceRow()).toMatchObject({ revision: 5 });
  });
});

describe("recovering a row written by a newer RetirePlan", () => {
  const newerRow = { singleton: "singleton", schemaVersion: SCHEMA_VERSION + 1, revision: 7, workspace: ws("Newer") };

  it("reports the newer version at load and keeps the row in place", async () => {
    const { provider, rowDb } = buildHarness({ seedWorkspaceRow: newerRow });
    expect(await provider.load()).toEqual({ kind: "recoverable", offered: null, newerVersion: SCHEMA_VERSION + 1 });
    expect(await rowDb.getWorkspaceRow()).toBe(newerRow);
  });

  it("repeated failed recovery neither evicts nor duplicates the valid backups", async () => {
    const backups = [TICKS[0]!, TICKS[1]!, TICKS[2]!].map((createdAt, i) => ({
      createdAt,
      workspace: ws(`Backup ${i + 1}`, `backup-${i + 1}`),
    }));
    const { provider, rowDb } = buildHarness({ seedWorkspaceRow: newerRow, seedBackupRows: backups, now: nowAt(3) });

    for (let attempt = 0; attempt < 5; attempt++) {
      await expect(startFresh(provider, ws("Replacement"))).rejects.toThrow(/newer RetirePlan/);
    }

    const retained = await rowDb.getBackupRows();
    expect(retained.map((row) => (row.workspace as Workspace).meta?.name)).toEqual([
      "Backup 1",
      "Backup 2",
      "Backup 3",
    ]);
    expect((await provider.restore())?.meta?.name).toBe("Backup 3");
    expect(await rowDb.getWorkspaceRow()).toBe(newerRow);
  });

  it("records the source schema version on new backups and restores them with it", async () => {
    const { provider, rowDb } = buildHarness({ now: nowAt(0) });
    await provider.save(ws("Current"));
    await provider.snapshot("test");
    const [backup] = await rowDb.getBackupRows();
    expect(backup?.schemaVersion).toBe(SCHEMA_VERSION);
    expect((await provider.restore())?.meta?.name).toBe("Current");
  });
});
