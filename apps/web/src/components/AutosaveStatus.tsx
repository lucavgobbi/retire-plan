import { useWorkspace } from "../store/api";
import { useAutosave, type StorageProvider } from "../storage";

export function AutosaveStatus({ provider, enabled }: { provider: StorageProvider; enabled: boolean }) {
  const { workspace } = useWorkspace();
  const autosave = useAutosave(workspace, { storage: provider, enabled });
  if (!autosave.error) return null;
  if (autosave.conflict)
    // Retrying cannot succeed while this tab holds an older revision. The live edits stay in memory for export.
    return (
      <div className="save-status save-error" aria-label="Workspace save error" role="alert">
        {autosave.error}{" "}
        <button type="button" onClick={() => window.location.reload()}>
          Reload tab
        </button>
      </div>
    );
  return (
    <div className="save-status save-error" aria-label="Workspace save error" role="alert">
      Could not save locally: {autosave.error}{" "}
      <button type="button" onClick={autosave.saveNow}>
        Retry save
      </button>
    </div>
  );
}
