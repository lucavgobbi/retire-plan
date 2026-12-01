import { useWorkspace } from "../store/api";
import { useAutosave, type StorageProvider } from "../storage";

export function AutosaveStatus({ provider, enabled }: { provider: StorageProvider; enabled: boolean }) {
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
