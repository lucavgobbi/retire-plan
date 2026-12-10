import { useEffect, useMemo, useRef } from "react";
import { createMemoryStorageProvider, type StorageProvider } from "../storage";
import { BaseScenarioSettings } from "./BaseScenarioSettings";
import { IconButton } from "./IconButton";
import { FileControls } from "./FileControls";
import { ThemeSetting } from "./ThemeSetting";
import { trapTab } from "./tabbable";
import "../settingsDialog.css";

/** Modal settings dialog: plan file controls plus base projection settings. */
export function SettingsDialog({ provider, onClose }: { provider?: StorageProvider; onClose: () => void }) {
  // Without local saving the workspace is still live: back import/restore with a
  // session-only provider so JSON export (and a backup before import) stay available.
  const sessionProvider = useMemo(() => createMemoryStorageProvider(), []);
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    panelRef.current?.focus();
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
      else if (panelRef.current) trapTab(event, panelRef.current);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="dialog-overlay settings-dialog-overlay" onClick={onClose}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-dialog-title"
        tabIndex={-1}
        className="panel dialog-panel settings-dialog-panel"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="section-heading settings-dialog-header">
          <div>
            <p className="eyebrow">WORKSPACE</p>
            <h2 id="settings-dialog-title">Settings</h2>
            <p>Set the defaults your scenarios inherit and manage workspace files.</p>
          </div>
          <IconButton icon="close" label="Close settings" onClick={onClose} />
        </header>
        <ThemeSetting />
        <FileControls provider={provider ?? sessionProvider} />
        <BaseScenarioSettings />
      </div>
    </div>
  );
}
