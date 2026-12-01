import { useState } from "react";
import { useWorkspace } from "../store/api";
import type { StorageProvider } from "../storage";
import { ambientDom, downloadWorkspaceJson, useExportImport } from "../content/planFileUi";
import { FormSection } from "./FormSection";

export function FileControls({ provider }: { provider: StorageProvider }) {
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
