import { useEffect, useRef } from "react";
import type { StorageProvider } from "../storage";
import { BaseScenarioSettings } from "./BaseScenarioSettings";
import { FileControls } from "./FileControls";
import { trapTab } from "./tabbable";
import "../settingsDialog.css";

/** Modal settings dialog: plan file controls plus base projection settings. */
export function SettingsDialog({ provider, onClose }: { provider?: StorageProvider; onClose: () => void }) {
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
