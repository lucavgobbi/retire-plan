import { useState } from "react";
import { ambientDom, downloadRawRowJson } from "./content/planFileUi";
import { withCurrentAge } from "./domain/age";
import { makeSampleWorkspace } from "./data/samplePlan";
import type { RecoveryOutcome, StorageProvider } from "./storage";
import type { Workspace } from "./store/api";

export type ReadyState = {
  kind: "ready";
  workspace: Workspace;
  sample: boolean;
  persist: boolean;
  firstLaunch?: boolean;
};
export type BootState = { kind: "loading" } | ReadyState | RecoveryOutcome | { kind: "error"; message: string };

/** Pre-workspace screen: shown while loading, and when the saved workspace needs recovery or failed to open. */
export function BootScreen({
  boot,
  storageProvider,
  onReady,
}: {
  boot: Exclude<BootState, ReadyState>;
  storageProvider: StorageProvider;
  onReady: (ready: ReadyState) => void;
}) {
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  // A row from a newer app cannot be replaced here, so only raw download and session-only use remain.
  const newerVersion = boot.kind === "recoverable" ? boot.newerVersion : undefined;
  async function recover(workspace: Workspace) {
    try {
      const currentWorkspace = withCurrentAge(workspace, new Date().getFullYear());
      await storageProvider.runExclusive(async (provider) => {
        await provider.snapshot("pre-recovery");
        await provider.save(currentWorkspace);
      });
      onReady({
        kind: "ready",
        workspace: currentWorkspace,
        sample: currentWorkspace.meta?.name === "Sample plan",
        persist: true,
      });
    } catch (error) {
      setRecoveryError(error instanceof Error ? error.message : String(error));
    }
  }
  if (boot.kind === "loading")
    return (
      <main className="app-shell boot-screen">
        <div className="panel">
          <p className="boot-loading" role="status">
            Opening your local workspace…
          </p>
        </div>
      </main>
    );
  return (
    <main className="app-shell boot-screen">
      <section className="panel">
        <header className="section-heading">
          <h1>Open your workspace</h1>
        </header>
        <p role="alert">
          {boot.kind === "error"
            ? boot.message
            : newerVersion !== undefined
              ? "This workspace was saved by a newer version of RetirePlan. Your data has not been changed. Update RetirePlan to open it here, or download the raw data."
              : "The saved workspace could not be read. Your current data has been kept."}
        </p>
        {recoveryError && <p role="alert">{recoveryError}</p>}
        <div className="toolbar">
          {boot.kind === "recoverable" && boot.offered && newerVersion === undefined && (
            <button onClick={() => void recover(boot.offered!)}>Restore previous workspace</button>
          )}
          {boot.kind === "recoverable" && (
            <button
              onClick={() => {
                void storageProvider
                  .readRawRow()
                  .then((row) => {
                    const dom = ambientDom();
                    if (dom) downloadRawRowJson(row, dom);
                  })
                  .catch((error) => setRecoveryError(String(error)));
              }}
            >
              Download current data as JSON
            </button>
          )}
          {newerVersion === undefined && (
            <button onClick={() => void recover(makeSampleWorkspace())}>Start with the sample plan</button>
          )}
          <button
            onClick={() => onReady({ kind: "ready", workspace: makeSampleWorkspace(), sample: true, persist: false })}
          >
            Continue without local saving
          </button>
        </div>
      </section>
    </main>
  );
}
