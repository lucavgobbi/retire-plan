import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ROUTES, RouteContent, type Route } from "./routes";
import { StoreProvider, useWorkspace } from "./store/api";
import { storage, type StorageProvider } from "./storage";
import { makeSampleWorkspace } from "./data/samplePlan";
import { AutosaveStatus } from "./components/AutosaveStatus";
import { SettingsDialog } from "./components/SettingsDialog";
import { SetupWizard } from "./components/SetupWizard";
import { useSetupWizard } from "./components/useSetupWizard";
import { BootScreen, type BootState } from "./BootScreen";

export function AppShell({
  provider,
  sample = false,
  firstLaunch = false,
}: {
  provider?: StorageProvider;
  sample?: boolean;
  firstLaunch?: boolean;
}) {
  const { workspace, activeRunId } = useWorkspace();
  const [route, setRoute] = useState<Route>("Plan");
  const routeRef = useRef(route);
  routeRef.current = route;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const {
    wizard,
    setWizard,
    wizardTrigger,
    sampleUntouched,
    setSampleAccepted,
    sampleAccepted,
    cleanSetup,
    deferSave,
    dismissWizard,
    finishWizard,
  } = useSetupWizard({ provider, firstLaunch });
  const settingsTrigger = useRef<HTMLButtonElement>(null);
  const wasSettingsOpen = useRef(false);
  useLayoutEffect(() => {
    if (!settingsOpen && wasSettingsOpen.current) settingsTrigger.current?.focus();
    wasSettingsOpen.current = settingsOpen;
  }, [settingsOpen]);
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
      <a className="skip-link" href="#main" inert={settingsOpen}>
        Skip to content
      </a>
      <header className="app-header" inert={settingsOpen}>
        <div>
          <span className="eyebrow">PRIVATE · ONTARIO · CAD</span>
          <div className="brand">RetirePlan</div>
        </div>
        <span className="local-badge">Local data only</span>
        <div className="app-setup-actions">
          <button ref={wizardTrigger} type="button" onClick={() => setWizard(cleanSetup ? "fresh" : "rerun")}>
            Run setup wizard
          </button>
          <button
            ref={settingsTrigger}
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
      <nav className="main-nav" aria-label="Main views" inert={settingsOpen}>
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
      <main id="main" inert={settingsOpen}>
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
      <footer className="app-footer" inert={settingsOpen}>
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

export default function App({ storageProvider = storage }: { storageProvider?: StorageProvider }) {
  const [boot, setBoot] = useState<BootState>({ kind: "loading" });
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
  return <BootScreen boot={boot} storageProvider={storageProvider} onReady={setBoot} />;
}
