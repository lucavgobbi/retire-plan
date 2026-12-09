// Regression tests for the review BLOCKER: overlapping async saves must not
// allow an old/slow save(A) to complete after a newer save(B) and overwrite the
// newer workspace. The hook serializes writes (promise chain) and coalesces.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useAutosave } from "./useAutosave";
import { createRowBackedStorageProvider } from "./core";
import { createMemoryRowDb } from "./memory";
import type { Workspace } from "../domain/types";
import { makeSampleWorkspace } from "../data/samplePlan";

/** Deferred-provider harness: save(A) blocks until explicitly released. */
function deferredProvider() {
  const releases: (() => void)[] = [];
  const savedNames: string[] = [];
  const backend = createMemoryRowDb();
  const put = backend.putWorkspaceRow;
  backend.putWorkspaceRow = async (row) => {
    const w = (row as { workspace: Workspace }).workspace;
    savedNames.push(w.meta?.name ?? "bare");
    if (w.meta?.name === "Old") await new Promise<void>((resolve) => releases.push(resolve));
    await put(row);
  };
  const provider = createRowBackedStorageProvider(backend);
  return { provider, savedNames, releases };
}

const ws = (name: string): Workspace => makeSampleWorkspace({ name, id: `id-${name}` });

describe("useAutosave serialization (stale-completion blocker regression)", () => {
  it("autosaves projection preferences and configured account values for reload and export", async () => {
    const backend = createMemoryRowDb();
    const provider = createRowBackedStorageProvider(backend);
    const original = ws("Projection preferences");
    const hook = renderHook(
      ({ value }: { value: Workspace }) => useAutosave(value, { storage: provider, delayMs: 1 }),
      { initialProps: { value: original } },
    );
    await waitFor(() => expect(hook.result.current.isCurrentSaved).toBe(true));

    const updated: Workspace = {
      ...original,
      plan: {
        ...original.plan,
        accounts: [
          ...original.plan.accounts,
          { id: "cash", name: "Savings", type: "cash", balance: 9_250, interestRate: 0.03 },
        ],
      },
      projectionScenarioId: "sample",
      projectionRunSummaryCollapsed: true,
      projectionActiveTab: "cashflow",
      projectionSankeyRange: { startYear: 2028, endYear: 2035 },
      hiddenProjectionColumns: ["tax.total"],
      hiddenProjectionCharts: ["net-worth"],
    };
    act(() => hook.rerender({ value: updated }));
    await waitFor(() => expect(hook.result.current.isCurrentSaved).toBe(true));

    const restored = await provider.load();
    expect(restored.kind).toBe("loaded");
    if (restored.kind === "loaded") {
      expect(restored.workspace.projectionScenarioId).toBe("sample");
      expect(restored.workspace.projectionRunSummaryCollapsed).toBe(true);
      expect(restored.workspace.projectionActiveTab).toBe("cashflow");
      expect(restored.workspace.projectionSankeyRange).toEqual({ startYear: 2028, endYear: 2035 });
      expect(restored.workspace.plan.accounts.find((account) => account.type === "cash")).toMatchObject({
        balance: 9_250,
        interestRate: 0.03,
      });
      expect(restored.workspace.hiddenProjectionColumns).toEqual(["tax.total"]);
      expect(restored.workspace.hiddenProjectionCharts).toEqual(["net-worth"]);
    }
  });

  it("never reports a newer editing snapshot as saved when an older write completes during its debounce", async () => {
    const { provider, releases } = deferredProvider();
    const hook = renderHook(
      ({ value }: { value: Workspace }) => useAutosave(value, { storage: provider, delayMs: 60_000 }),
      { initialProps: { value: ws("Old") } },
    );
    act(() => hook.result.current.saveNow());
    await waitFor(() => expect(releases).toHaveLength(1));
    act(() => hook.rerender({ value: ws("New") }));
    await act(async () => {
      releases[0]!();
    });
    await waitFor(() => expect(hook.result.current.status).toBe("saved"));
    expect(hook.result.current.isCurrentSaved).toBe(false);
    act(() => hook.result.current.saveNow());
    await waitFor(() => expect(hook.result.current.isCurrentSaved).toBe(true));
    const loaded = await provider.load();
    if (loaded.kind === "loaded") expect(loaded.workspace.meta?.name).toBe("New");
  });
  it("never lets an old slow save overwrite a newer workspace; saves run in order", async () => {
    const { provider, savedNames, releases } = deferredProvider();

    const hook = renderHook(
      ({ value }: { value: Workspace }) => useAutosave(value, { storage: provider, delayMs: 1 }),
      { initialProps: { value: ws("Old") } },
    );

    // Old starts (and stays in flight — deferred provider).
    await waitFor(() => expect(hook.result.current.status).toBe("saving"));
    expect(savedNames).toEqual(["Old"]);

    // User keeps editing while "Old" is still saving.
    act(() => {
      hook.rerender({ value: ws("New") });
    });

    // Serialization guarantee: "New" has NOT started while "Old" is in flight.
    await waitFor(() => expect(hook.result.current.status).toBe("saving"));
    expect(savedNames).toEqual(["Old"]);

    // Release the old save: completion is SUPERSEDED (no bookkeeping), then the
    // chained drain saves the newer workspace.
    await act(async () => {
      releases[0]?.();
    });

    await waitFor(() => expect(hook.result.current.status).toBe("saved"));
    expect(savedNames).toEqual(["Old", "New"]);
    // The persisted row can only end as the NEWER workspace:
    expect(savedNames.at(-1)).toBe("New");
    expect(hook.result.current.error).toBeNull();
  });

  it("coalesces no-change saves (unchanged content does not re-save)", async () => {
    const stable = ws("Stable");
    const { provider, savedNames } = deferredProvider();
    const hook = renderHook(
      ({ value }: { value: Workspace }) => useAutosave(value, { storage: provider, delayMs: 1 }),
      { initialProps: { value: stable } },
    );
    await waitFor(() => expect(hook.result.current.status).toBe("saved"));
    expect(savedNames).toEqual(["Stable"]);
    // Same content re-render (new object, same JSON):
    act(() => {
      hook.rerender({ value: makeSampleWorkspaceStableClone(stable) });
    });

    await vi.waitFor(() => expect(hook.result.current.status).toBe("saved"));
    // No second save was issued for identical content:
    expect(savedNames).toEqual(["Stable"]);
  });

  it("saveNow() bypasses the debounce and serializes behind in-flight writes", async () => {
    const { provider, savedNames } = deferredProvider();
    const hook = renderHook(
      ({ value }: { value: Workspace }) => useAutosave(value, { storage: provider, delayMs: 60_000 }),
      { initialProps: { value: ws("Queued") } },
    );
    // No debounce-fired saves yet (60 s delay):
    expect(savedNames).toEqual([]);
    act(() => {
      hook.result.current.saveNow();
    });
    await waitFor(() => expect(hook.result.current.status).toBe("saved"));
    expect(savedNames).toEqual(["Queued"]);
  });
});

function makeSampleWorkspaceStableClone(w: Workspace): Workspace {
  return JSON.parse(JSON.stringify(w)) as Workspace;
}

describe("useAutosave cross-tab conflicts", () => {
  it("reports a conflict (not a retryable error) when another tab saved first", async () => {
    const backend = createMemoryRowDb();
    const thisTab = createRowBackedStorageProvider(backend);
    const otherTab = createRowBackedStorageProvider(backend);
    expect((await thisTab.load()).kind).toBe("fresh");
    await otherTab.save(ws("Other tab"));

    const hook = renderHook(({ value }: { value: Workspace }) => useAutosave(value, { storage: thisTab, delayMs: 1 }), {
      initialProps: { value: ws("This tab") },
    });
    await waitFor(() => expect(hook.result.current.status).toBe("error"));
    expect(hook.result.current.conflict).toBe(true);
    expect(hook.result.current.error).toMatch(/changed in another RetirePlan tab/);
    expect(hook.result.current.isCurrentSaved).toBe(false);
    expect(await backend.getWorkspaceRow()).toMatchObject({ revision: 1, workspace: { meta: { name: "Other tab" } } });
  });
});

describe("useAutosave page lifecycle", () => {
  afterEach(() => {
    delete (document as unknown as Record<string, unknown>).visibilityState;
  });

  function setVisibility(state: "hidden" | "visible") {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  }

  /** Saves `first`, then rewrites it to `edited` with a debounce far too long to fire during the test. */
  async function editWithDebounceStillPending(first: Workspace, edited: Workspace) {
    const backend = createMemoryRowDb();
    const provider = createRowBackedStorageProvider(backend);
    const hook = renderHook(
      ({ value, delayMs }: { value: Workspace; delayMs: number }) => useAutosave(value, { storage: provider, delayMs }),
      { initialProps: { value: first, delayMs: 1 } },
    );
    await waitFor(() => expect(hook.result.current.isCurrentSaved).toBe(true));
    act(() => hook.rerender({ value: edited, delayMs: 60_000 }));
    expect(hook.result.current.isCurrentSaved).toBe(false);
    return { backend, provider, hook };
  }

  it("flushes a pending valid edit when the page becomes hidden, before any reload", async () => {
    const { provider, hook } = await editWithDebounceStillPending(ws("Before hide"), ws("Typed then hidden"));
    setVisibility("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(hook.result.current.isCurrentSaved).toBe(true));
    expect(await provider.load()).toMatchObject({ kind: "loaded", workspace: { meta: { name: "Typed then hidden" } } });
  });

  it("flushes a pending valid edit on pagehide", async () => {
    const { provider, hook } = await editWithDebounceStillPending(ws("Before pagehide"), ws("Typed then closed"));
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    await waitFor(() => expect(hook.result.current.isCurrentSaved).toBe(true));
    expect(await provider.load()).toMatchObject({ kind: "loaded", workspace: { meta: { name: "Typed then closed" } } });
  });

  it("does not flush invalid mid-edit input on hide; its debounce still governs the save", async () => {
    const invalid = ws("Invalid mid-edit");
    invalid.plan.accounts[0]!.balance = -1;
    const { backend, hook } = await editWithDebounceStillPending(ws("Last valid"), invalid);
    setVisibility("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(hook.result.current.status).toBe("saved");
    expect(hook.result.current.isCurrentSaved).toBe(false);
    expect(await backend.getWorkspaceRow()).toMatchObject({ workspace: { meta: { name: "Last valid" } } });
  });

  it("does not ask before unloading a freshly loaded tab that has no edits", () => {
    const provider = createRowBackedStorageProvider(createMemoryRowDb());
    const hook = renderHook(() => useAutosave(ws("Just loaded"), { storage: provider, delayMs: 60_000 }));
    const guarded = new Event("beforeunload", { cancelable: true });
    act(() => {
      window.dispatchEvent(guarded);
    });
    expect(guarded.defaultPrevented).toBe(false);
    hook.unmount();
  });

  it("asks before unloading a first edit that has not been saved yet", () => {
    const provider = createRowBackedStorageProvider(createMemoryRowDb());
    const hook = renderHook(
      ({ value }: { value: Workspace }) => useAutosave(value, { storage: provider, delayMs: 60_000 }),
      { initialProps: { value: ws("Just loaded") } },
    );
    act(() => hook.rerender({ value: ws("First edit") }));
    const guarded = new Event("beforeunload", { cancelable: true });
    act(() => {
      window.dispatchEvent(guarded);
    });
    expect(guarded.defaultPrevented).toBe(true);
    hook.unmount();
  });

  it("asks before unloading until the latest workspace is confirmed, and not after", async () => {
    const { hook } = await editWithDebounceStillPending(ws("Confirmed"), ws("Unconfirmed"));
    const guarded = new Event("beforeunload", { cancelable: true });
    act(() => {
      window.dispatchEvent(guarded);
    });
    expect(guarded.defaultPrevented).toBe(true);
    await waitFor(() => expect(hook.result.current.isCurrentSaved).toBe(true));

    const settled = new Event("beforeunload", { cancelable: true });
    act(() => {
      window.dispatchEvent(settled);
    });
    expect(settled.defaultPrevented).toBe(false);
  });
});
