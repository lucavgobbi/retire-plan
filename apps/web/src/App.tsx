import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ROUTES, RouteContent, type Route } from "./routes";
import { StoreProvider, useWorkspace, type Workspace } from "./store/api";
import { storage, suspendAutosave, useAutosave, type StorageProvider, type RecoveryOutcome } from "./storage";
import { makeSampleWorkspace } from "./data/samplePlan";
import { ambientDom, downloadRawRowJson, downloadWorkspaceJson, useExportImport } from "./content/planFileUi";
import { BaseScenarioSettings } from "./components/BaseScenarioSettings";
import { FormSection } from "./components/FormSection";
import { SetupWizard } from "./components/SetupWizard";
import { createEmptyWorkspace } from "./domain/defaults";
import { withCurrentAge } from "./domain/age";
import type { ScenarioBase } from "./domain/types";
import "./settingsDialog.css";

function FileControls({ provider }: { provider: StorageProvider }) {
  const { workspace } = useWorkspace();
  const file = useExportImport({ storage: provider });
  const [error, setError] = useState<string | null>(null);
  const perform = (operation: () => Promise<void>) => {
    void operation().catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)));
  };
  const candidate = file.candidate;
  return (
    <FormSection
      title="Workspace files"
      description="Import a workspace JSON file or export a backup."
      className="file-controls"
    >
      <div className="toolbar">
        <strong>{workspace.meta?.name ?? "Untitled plan"}</strong>
        <button
          type="button"
          onClick={() => {
            const dom = ambientDom();
            if (dom) downloadWorkspaceJson(workspace, dom);
          }}
        >
          Export JSON
        </button>
        <label className="file-input-label">
          Import JSON{" "}
          <input
            type="file"
            accept=".json,application/json"
            disabled={file.busy}
            onChange={(event) => {
              const chosen = event.currentTarget.files?.[0];
              if (chosen) perform(() => file.importFile(chosen));
              event.currentTarget.value = "";
            }}
          />
        </label>
      </div>
      {(error || file.errors) && (
        <div role="alert">
          {error}
          {file.errors?.map((message) => (
            <p key={message}>{message}</p>
          ))}
        </div>
      )}
      {file.rejectedSourceText !== null && (
        <details>
          <summary>Inspect original JSON</summary>
          <textarea aria-label="JSON for inspection" readOnly rows={6} value={file.rejectedSourceText} />
          <button
            type="button"
            onClick={() => {
              if (!navigator.clipboard) {
                setError("Select the JSON text above and copy it with your keyboard.");
                return;
              }
              void navigator.clipboard
                .writeText(file.rejectedSourceText ?? "")
                .then(() => setError(null))
                .catch(() => setError("Select the JSON text above and copy it with your keyboard."));
            }}
          >
            Copy JSON for inspection
          </button>
        </details>
      )}
      {candidate && (
        <div className="import-preview" role="region" aria-label="Import preview">
          <h2>Review import</h2>
          <p>
            {candidate.fileName} · {candidate.preview.planName} · {candidate.preview.profile} ·{" "}
            {candidate.preview.scenarioCount} scenarios · schema {candidate.preview.importedVersion}
          </p>
          <p>
            Validated. Replace “{workspace.meta?.name ?? "Untitled plan"}” (updated{" "}
            {workspace.meta?.updatedAt ?? "not saved"}; {workspace.scenarios.length} scenarios)? A backup will be saved
            first.
          </p>
          <div className="toolbar">
            <button type="button" disabled={file.busy} onClick={() => perform(file.confirmReplace)}>
              Replace workspace
            </button>
            <button type="button" disabled={file.busy} onClick={file.cancelPreview}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {file.notice && (
        <div className="banner" role="status">
          {file.notice}{" "}
          <button type="button" disabled={file.busy} onClick={() => perform(file.restorePrevious)}>
            Restore previous
          </button>
          <button type="button" onClick={file.dismissNotice}>
            Dismiss
          </button>
        </div>
      )}
    </FormSection>
  );
}

function AutosaveStatus({ provider, enabled }: { provider: StorageProvider; enabled: boolean }) {
  const { workspace } = useWorkspace();
  const autosave = useAutosave(workspace, { storage: provider, enabled });
  if (!autosave.error) return null;
  return (
    <div className="save-status save-error" aria-label="Workspace save error" role="alert">
      Could not save locally: {autosave.error}{" "}
      <button type="button" onClick={autosave.saveNow}>
        Retry save
      </button>
    </div>
  );
}

/** Modal settings dialog: plan file controls plus base projection settings. */
function SettingsDialog({ provider, onClose }: { provider?: StorageProvider; onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="dialog-overlay settings-dialog-overlay" onClick={onClose}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-dialog-title"
        tabIndex={-1}
        className="dialog-panel settings-dialog-panel"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="dialog-header settings-dialog-header">
          <div>
            <p className="eyebrow">WORKSPACE</p>
            <h2 id="settings-dialog-title">Settings</h2>
            <p className="settings-dialog-intro">Set the defaults your scenarios inherit and manage workspace files.</p>
          </div>
          <button type="button" aria-label="Close settings" onClick={onClose}>
            ✕
          </button>
        </div>
        {provider && <FileControls provider={provider} />}
        <BaseScenarioSettings />
      </div>
    </div>
  );
}

export function AppShell({
  provider,
  sample = false,
  firstLaunch = false,
}: {
  provider?: StorageProvider;
  sample?: boolean;
  firstLaunch?: boolean;
}) {
  const { workspace, baseScenario: effectiveBaseScenario, dispatch, activeRunId } = useWorkspace();
  const [route, setRoute] = useState<Route>("Plan");
  const routeRef = useRef(route);
  routeRef.current = route;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [wizard, setWizard] = useState<"fresh" | "rerun" | null>(firstLaunch ? "fresh" : null);
  const [firstSample] = useState(firstLaunch ? workspace : null);
  const [sampleAccepted, setSampleAccepted] = useState(false);
  const wizardTrigger = useRef<HTMLButtonElement>(null);
  const wasWizardOpen = useRef(false);
  const sampleUntouched =
    firstSample !== null &&
    workspace.plan === firstSample.plan &&
    workspace.baseScenario === firstSample.baseScenario &&
    workspace.scenarios === firstSample.scenarios;
  const useCleanSetup = sampleUntouched && !sampleAccepted;
  const deferSave = wizard === "fresh" || useCleanSetup;
  const dismissWizard = () => setWizard(null);
  useLayoutEffect(() => {
    if (!wizard && wasWizardOpen.current) wizardTrigger.current?.focus();
    wasWizardOpen.current = wizard !== null;
  }, [wizard]);
  async function finishWizard(plan: Workspace["plan"], baseScenario: ScenarioBase) {
    const startingFresh = wizard === "fresh";
    if (
      !startingFresh &&
      JSON.stringify(plan) === JSON.stringify(workspace.plan) &&
      JSON.stringify(baseScenario) === JSON.stringify(effectiveBaseScenario)
    ) {
      dismissWizard();
      return;
    }
    const next = startingFresh
      ? {
          ...createEmptyWorkspace(),
          meta: { id: crypto.randomUUID(), name: "My plan", updatedAt: new Date().toISOString() },
          plan,
          baseScenario,
        }
      : { ...workspace, plan, baseScenario };
    const resume = provider ? suspendAutosave(provider) : undefined;
    try {
      await provider?.save(next);
      dispatch(
        startingFresh ? { type: "workspace/loaded", workspace: next } : { type: "plan/applySetup", plan, baseScenario },
      );
      resume?.(next);
      dismissWizard();
    } catch (error) {
      resume?.();
      throw error;
    }
  }
  const navigate = (next: Route) => {
    setRoute(next);
  };
  useEffect(() => {
    if (activeRunId !== null && routeRef.current !== "Compare") setRoute("Projection");
  }, [activeRunId]);
  useEffect(() => {
    if (route !== "Projection") return;
    const target =
      document.querySelector<HTMLElement>("#projection-panel-cashflow:not([hidden]) #projection-year-table") ??
      document.getElementById("projection-results");
    target?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    target?.focus({ preventScroll: true });
  }, [route]);
  return (
    <div className="app-shell" inert={wizard !== null} aria-hidden={wizard ? true : undefined}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="app-header">
        <div>
          <span className="eyebrow">PRIVATE · ONTARIO · CAD</span>
          <div className="brand">RetirePlan</div>
        </div>
        <span className="local-badge">Local data only</span>
        <div className="app-setup-actions">
          <button ref={wizardTrigger} type="button" onClick={() => setWizard(useCleanSetup ? "fresh" : "rerun")}>
            Run setup wizard
          </button>
          <button
            type="button"
            className="settings-button"
            aria-label="Settings"
            title="Settings"
            onClick={() => setSettingsOpen(true)}
          >
            <svg
              aria-hidden="true"
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="3.2" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>
      </header>
      {settingsOpen && <SettingsDialog provider={provider} onClose={() => setSettingsOpen(false)} />}
      <nav className="main-nav" aria-label="Main views">
        {ROUTES.map((name) => (
          <button
            key={name}
            type="button"
            aria-current={name === route ? "page" : undefined}
            onClick={() => navigate(name)}
          >
            {name}
          </button>
        ))}
      </nav>
      <main id="main">
        {sample && workspace.meta?.name === "Sample plan" && (
          <div className="banner sample-plan-banner">
            <span>Sample plan — edit the example or import your own JSON workspace.</span>
            {provider && sampleUntouched && !sampleAccepted && (
              <button type="button" onClick={() => setSampleAccepted(true)}>
                Keep sample plan
              </button>
            )}
          </div>
        )}
        {provider && <AutosaveStatus provider={provider} enabled={!deferSave} />}
        <RouteContent route={route} />
      </main>
      <footer className="app-footer">
        <div className="app-footer-inner">
          <span>🇨🇦 Proudly vibe coded in Toronto</span>
          <span className="app-footer-separator" aria-hidden="true">
            |
          </span>
          <a
            className="app-footer-link"
            href="https://github.com/lucavgobbi/retire-plan"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="github.com/lucavgobbi - retire-plan on GitHub (opens in a new tab)"
          >
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
              <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
            </svg>
            <span>github.com/lucavgobbi</span>
          </a>
        </div>
      </footer>
      {wizard && (
        <SetupWizard
          startingFresh={wizard === "fresh"}
          workspace={workspace}
          onCancel={dismissWizard}
          onFinish={finishWizard}
        />
      )}
    </div>
  );
}

type BootState =
  | { kind: "loading" }
  | { kind: "ready"; workspace: Workspace; sample: boolean; persist: boolean; firstLaunch?: boolean }
  | RecoveryOutcome
  | { kind: "error"; message: string };
export default function App({ storageProvider = storage }: { storageProvider?: StorageProvider }) {
  const [boot, setBoot] = useState<BootState>({ kind: "loading" });
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void storageProvider
      .load()
      .then((outcome) => {
        if (!active) return;
        if (outcome.kind === "recoverable") setBoot(outcome);
        else
          setBoot({
            kind: "ready",
            workspace: outcome.kind === "fresh" ? makeSampleWorkspace() : outcome.workspace,
            sample: outcome.kind === "fresh",
            firstLaunch: outcome.kind === "fresh",
            persist: true,
          });
      })
      .catch((error) => {
        if (active) setBoot({ kind: "error", message: error instanceof Error ? error.message : String(error) });
      });
    return () => {
      active = false;
    };
  }, [storageProvider]);
  async function recover(workspace: Workspace) {
    try {
      const currentWorkspace = withCurrentAge(workspace, new Date().getFullYear());
      await storageProvider.runExclusive(async (provider) => {
        await provider.snapshot("pre-recovery");
        await provider.save(currentWorkspace);
      });
      setBoot({
        kind: "ready",
        workspace: currentWorkspace,
        sample: currentWorkspace.meta?.name === "Sample plan",
        persist: true,
      });
    } catch (error) {
      setRecoveryError(error instanceof Error ? error.message : String(error));
    }
  }
  if (boot.kind === "ready")
    return (
      <StoreProvider initialWorkspace={boot.workspace}>
        <AppShell
          provider={boot.persist ? storageProvider : undefined}
          sample={boot.sample}
          firstLaunch={boot.firstLaunch}
        />
      </StoreProvider>
    );
  if (boot.kind === "loading")
    return (
      <main className="app-shell">
        <p role="status">Opening your local workspace…</p>
      </main>
    );
  return (
    <main className="app-shell">
      <section className="panel">
        <h1>Open your workspace</h1>
        <p role="alert">
          {boot.kind === "error"
            ? boot.message
            : "The saved workspace could not be read. Your current data has been kept."}
        </p>
        {recoveryError && <p role="alert">{recoveryError}</p>}
        <div className="toolbar">
          {boot.kind === "recoverable" && boot.offered && (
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
          <button onClick={() => void recover(makeSampleWorkspace())}>Start with the sample plan</button>
          <button
            onClick={() => setBoot({ kind: "ready", workspace: makeSampleWorkspace(), sample: true, persist: false })}
          >
            Continue without local saving
          </button>
        </div>
      </section>
    </main>
  );
}
