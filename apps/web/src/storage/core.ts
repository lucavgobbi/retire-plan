// Lane B (Task 3). StorageProvider semantics — BACKEND-AGNOSTIC core.
//
// db.ts (IndexedDB) and memory.ts (tests) each implement the tiny RowDb seam
// below; the "never destroys data" recovery ladder is written exactly once here:
//   * load(): clean DB → fresh; valid row → loaded; corrupt/foreign-version row
//     → recoverable (raw row kept in place, newest valid backup offered)
//   * save(): refuses INVALID workspaces (throw) and refuses to overwrite a row
//     saved by a NEWER app version — safe errors, no silent data loss
//   * snapshot(reason): copies the CURRENT row into `backups` — even a corrupt
//     one (pre-import contract Task 4 step 4; "start fresh" backup first) —
//     FIFO-capped at 3
//   * restore(): returns the newest VALID backup (corrupt backups are skipped,
//     not served and not deleted)
//   * readRawRow(): raw persisted row verbatim, for the recovery UI's debug
//     download — no interpretation, no validation.
//
// WRITE LINEARIZATION (review fix for the cross-save race): the autosave hook's
// local queue is NOT sufficient — independent callers (import/restore/startFresh
// flows) write through the SAME provider. Every operation here is therefore
// serialized through one shared chain, and destructive multi-step flows run via
// runExclusive() so no interleaved save can land between their steps.
//
// CROSS-TAB REVISIONS: the workspace row carries a `revision` that every save
// increments. A provider remembers the revision it last loaded or saved and sends
// it with each write; the backend compares it with the stored row and writes in the
// same transaction. A stale tab therefore gets a WorkspaceConflictError instead of
// silently overwriting another tab's (or an import's) newer row.
import type { Workspace } from "../domain/types";
import { normalizeComparisonPreference } from "../domain/comparisonSelection";
import { createEmptyWorkspace } from "../domain/defaults";
import { SCHEMA_VERSION, validateWorkspace } from "./schema";
import { migrateWorkspaceRow } from "./migrations";

export interface LoadOutcome {
  kind: "loaded" | "fresh";
  workspace: Workspace;
}
export interface RecoveryOutcome {
  kind: "recoverable";
  /** Newest valid backup, if any — also obtainable later via restore(). */
  offered: Workspace | null;
  /** Set when the stored row was written by a newer RetirePlan; it cannot be replaced by this app. */
  newerVersion?: number;
}
export type LoadResult = LoadOutcome | RecoveryOutcome;

/**
 * A save was refused because the stored row changed after this provider last loaded
 * or saved it (another tab, or an import in another tab). Nothing was written; the
 * caller's in-memory workspace is untouched and should be exported or reloaded.
 */
export class WorkspaceConflictError extends Error {
  readonly expectedRevision: number;
  readonly storedRevision: number;
  constructor(expectedRevision: number, storedRevision: number) {
    super(
      "This plan was changed in another RetirePlan tab, so this tab's edits were not saved. " +
        "Export a copy from Settings, then reload this tab to continue from the saved plan.",
    );
    this.name = "WorkspaceConflictError";
    this.expectedRevision = expectedRevision;
    this.storedRevision = storedRevision;
  }
}

/** Revision of a persisted row. Rows written before revisions existed count as revision 0. */
export function revisionOfRow(row: unknown): number {
  const revision = isRecordRow(row) ? row.revision : undefined;
  return typeof revision === "number" && Number.isSafeInteger(revision) && revision >= 0 ? revision : 0;
}

export interface StorageProvider {
  load(): Promise<LoadResult>;
  save(w: Workspace): Promise<void>;
  snapshot(reason: string): Promise<void>;
  restore(): Promise<Workspace | null>;
  /** Raw workspace row exactly as persisted (undefined if none) — debug/recovery UI. */
  readRawRow(): Promise<unknown>;
  /**
   * Runs op with EXCLUSIVE serialized access (no other read/write can interleave).
   * REQUIRED for destructive flows: backup-then-swap sequences must be atomic
   * against autosave and other writers.
   */
  runExclusive<T>(op: (provider: StorageProvider) => Promise<T>): Promise<T>;
}

/**
 * Backend seam: one workspace row + a keyed set of backup rows. Backups are
 * write-mostly (FIFO evictions delete); keys are comparable integers (newer >
 * older is NOT guaranteed by implementations — restore() sorts by createdAt).
 */
export interface RowDb {
  /** undefined = no row yet (clean). */
  getWorkspaceRow(): Promise<unknown>;
  /**
   * Replaces the workspace row. When expectedRevision is given, the backend must
   * compare it with the stored row's revision and write in ONE read-write transaction;
   * on mismatch it writes nothing and throws WorkspaceConflictError.
   */
  putWorkspaceRow(row: unknown, expectedRevision?: number): Promise<void>;
  /** schemaVersion is the source row's payload version; undefined for legacy backups. */
  getBackupRows(): Promise<{ key: string; createdAt: string; workspace: unknown; schemaVersion?: number }[]>;
  addBackupRow(createdAt: string, workspace: unknown, schemaVersion: number | undefined): Promise<string>;
  deleteBackupRow(key: string): Promise<void>;
}

/**
 * Restores the newest backup first (snapshot of NOW), then (over)writes the
 * workspace row with `fresh`. Runs atomically — never calls the provider from
 * outside runExclusive.
 */
export async function startFresh(provider: StorageProvider, fresh: Workspace): Promise<void> {
  await provider.runExclusive(async (p) => {
    await p.snapshot("start-fresh");
    await p.save(fresh);
  });
}

export function createRowBackedStorageProvider(backend: RowDb, options: { now?: () => string } = {}): StorageProvider {
  const now = options.now ?? (() => new Date().toISOString());
  const FIFO_CAP = 3;

  /** Shared op chain — EVERY operation (read too) runs through this, tail-linked. */
  let chain: Promise<unknown> = Promise.resolve();
  const linearize = <T>(op: () => Promise<T>): Promise<T> => {
    const run = chain.then(op, op); // a failed op must not poison the chain
    // Keep the chain alive; let the CALLER's promise carry the error.
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  /** Revision this provider last loaded or saved; undefined until its first load or save. */
  let baseRevision: number | undefined;

  async function newestValidBackup(): Promise<Workspace | null> {
    const rows = await backend.getBackupRows();
    const newestFirst = [...rows].sort(newestBackupFirst);
    for (const row of newestFirst) {
      // Backups saved before source versions were recorded carry none; they are read as v1.
      const migrated = migrateWorkspaceRow({ schemaVersion: row.schemaVersion ?? 1, workspace: row.workspace });
      if (migrated.ok && validateWorkspace(migrated.workspace).length === 0)
        return normalizeComparisonPreference(migrated.workspace as Workspace);
    }
    return null;
  }

  const direct: StorageProvider = {
    load: loadDirect,
    save: saveDirect,
    snapshot: snapshotDirect,
    restore: newestValidBackup,
    readRawRow: () => backend.getWorkspaceRow(),
    runExclusive: (op) => op(direct),
  };
  return {
    load: () => linearize(direct.load),
    save: (workspace) => linearize(() => direct.save(workspace)),
    snapshot: (reason) => linearize(() => direct.snapshot(reason)),
    restore: () => linearize(direct.restore),
    readRawRow: () => linearize(direct.readRawRow),
    runExclusive: (op) => linearize(() => op(direct)),
  };

  // --- direct (barrier-internal) op bodies, shared by plain + exclusive paths ---
  function loadDirect(): Promise<LoadResult> {
    return (async () => {
      const raw = await backend.getWorkspaceRow();
      baseRevision = revisionOfRow(raw);
      if (raw === undefined) return { kind: "fresh", workspace: createEmptyWorkspace() } as const;
      const migrated = migrateWorkspaceRow(raw);
      const workspace: unknown = migrated.ok ? migrated.workspace : undefined;
      if (!migrated.ok || validateWorkspace(workspace).length > 0) {
        const newerVersion = migrated.ok ? undefined : (migrated.newerVersion ?? undefined);
        return {
          kind: "recoverable",
          offered: await newestValidBackup(),
          ...(newerVersion !== undefined ? { newerVersion } : {}),
        } as const;
      }
      return { kind: "loaded", workspace: normalizeComparisonPreference(workspace as Workspace) } as const;
    })();
  }

  async function saveDirect(w: Workspace): Promise<void> {
    const errors = validateWorkspace(w);
    if (errors.length > 0) {
      throw new Error(`Refused to save an invalid workspace (data kept untouched). Problems: ${errors.join("; ")}`);
    }
    const existing = await backend.getWorkspaceRow();
    if (isNewerRow(existing)) {
      throw new Error(
        `Refused to overwrite a workspace row saved by a newer RetirePlan ` +
          `(${String(existing.schemaVersion)} > ${SCHEMA_VERSION}). ` +
          "Snapshot it and update the app first.",
      );
    }
    // A provider that has not loaded or saved yet adopts the stored revision; the
    // compare-and-write below still rejects a row that changes before the write lands.
    const expectedRevision = (baseRevision ??= revisionOfRow(existing));
    const normalized = normalizeComparisonPreference(w);
    const stamped = normalized.meta ? { ...normalized, meta: { ...normalized.meta, updatedAt: now() } } : normalized;
    await backend.putWorkspaceRow(
      {
        singleton: "singleton",
        schemaVersion: SCHEMA_VERSION,
        revision: expectedRevision + 1,
        workspace: structuredCloneJson(stamped),
      },
      expectedRevision,
    );
    baseRevision = expectedRevision + 1;
  }

  async function snapshotDirect(): Promise<void> {
    const raw = await backend.getWorkspaceRow();
    if (raw === undefined || !isRecordRow(raw)) return;
    // Replacement eligibility comes first: saveDirect refuses to overwrite a newer row, so a
    // copy of it could never be restored by this app and would only evict usable backups.
    if (isNewerRow(raw)) return;
    const schemaVersion = typeof raw.schemaVersion === "number" ? raw.schemaVersion : undefined;
    await backend.addBackupRow(now(), raw.workspace, schemaVersion);
    const rows = await backend.getBackupRows();
    if (rows.length > FIFO_CAP) {
      const newestFirst = [...rows].sort(newestBackupFirst);
      for (const row of newestFirst.slice(FIFO_CAP)) {
        await backend.deleteBackupRow(row.key);
      }
    }
  }
}

function isRecordRow(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True when the row's payload version is newer than this app understands. */
function isNewerRow(value: unknown): value is Record<string, unknown> & { schemaVersion: number } {
  return isRecordRow(value) && typeof value.schemaVersion === "number" && value.schemaVersion > SCHEMA_VERSION;
}

/** Auto-increment keys preserve insertion order when timestamps tie. */
function newestBackupFirst(a: { createdAt: string; key: string }, b: { createdAt: string; key: string }): number {
  return compareDesc(a.createdAt, b.createdAt) || Number(b.key) - Number(a.key);
}

function compareDesc(a: string, b: string): number {
  if (a === b) return 0;
  return a > b ? -1 : 1;
}

function structuredCloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
