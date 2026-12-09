import { useCallback, useEffect, useRef, useState } from "react";
import type { Workspace } from "../domain/types";
import { storage, type StorageProvider } from "./db";
import { WorkspaceConflictError } from "./core";
import { validateWorkspace } from "./schema";

export type AutosaveStatus = "idle" | "saving" | "saved" | "error";
export interface AutosaveOptions {
  storage?: StorageProvider;
  delayMs?: number;
  enabled?: boolean;
}
export interface AutosaveResult {
  status: AutosaveStatus;
  error: string | null;
  /** True when the error is a cross-tab conflict: retrying cannot succeed until the tab reloads. */
  conflict: boolean;
  saveNow: () => void;
  /** True only when this exact editing snapshot has completed persistence. */
  isCurrentSaved: boolean;
}
type Listener = (paused: boolean, replacement?: Workspace) => void;
const listeners = new WeakMap<StorageProvider, Set<Listener>>();

/** Cancel pending autosaves before a destructive operation and drain started ones
 * through the provider queue. Successful replacements stay gated until React
 * renders that workspace, so a pre-dispatch timer cannot enqueue the old state. */
export function suspendAutosave(provider: StorageProvider): (replacement?: Workspace) => void {
  for (const listener of listeners.get(provider) ?? []) listener(true);
  return (replacement) => {
    for (const listener of listeners.get(provider) ?? []) listener(false, replacement);
  };
}

export function useAutosave(workspace: Workspace, options: AutosaveOptions = {}): AutosaveResult {
  const provider = options.storage ?? storage;
  const delayMs = options.delayMs ?? 800;
  const enabled = options.enabled ?? true;
  const [status, setStatus] = useState<AutosaveStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [revision, setRevision] = useState(0);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const paused = useRef(false);
  const expectedJson = useRef<string | null>(null);
  const completedJson = useRef<string | null>(null);
  // The workspace this tab started with: leaving without edits never needs a prompt.
  const loadedJson = useRef<string | null>(null);
  loadedJson.current ??= JSON.stringify(workspace);
  const enqueuedJson = useRef<string | null>(null);
  const generation = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    const listener: Listener = (suspended, replacement) => {
      paused.current = suspended;
      generation.current += 1;
      enqueuedJson.current = null;
      if (timer.current !== null) clearTimeout(timer.current);
      if (!suspended) {
        expectedJson.current = replacement ? JSON.stringify(replacement) : null;
        completedJson.current = replacement ? JSON.stringify(replacement) : null;
        setStatus(replacement ? "saved" : "idle");
        if (replacement) {
          setError(null);
          setConflict(false);
        }
        setRevision((value) => value + 1);
      }
    };
    const registered = listeners.get(provider) ?? new Set<Listener>();
    registered.add(listener);
    listeners.set(provider, registered);
    return () => {
      mounted.current = false;
      registered.delete(listener);
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, [provider]);

  const requestSave = useCallback(() => {
    if (!enabled) return;
    const ws = workspaceRef.current;
    const serialized = JSON.stringify(ws);
    if (paused.current || (expectedJson.current !== null && serialized !== expectedJson.current)) return;
    expectedJson.current = null;
    if (serialized === completedJson.current || serialized === enqueuedJson.current) return;
    const request = ++generation.current;
    enqueuedJson.current = serialized;
    setStatus("saving");
    void provider
      .save(ws)
      .then(() => {
        if (!mounted.current || generation.current !== request) return;
        completedJson.current = serialized;
        enqueuedJson.current = null;
        setError(null);
        setConflict(false);
        setStatus("saved");
        // Fast providers can batch saving→saved into the existing saved state;
        // render the newly confirmed snapshot even when the status string repeats.
        setRevision((value) => value + 1);
      })
      .catch((cause: unknown) => {
        if (!mounted.current || generation.current !== request) return;
        enqueuedJson.current = null;
        setError(cause instanceof Error ? cause.message : String(cause));
        setConflict(cause instanceof WorkspaceConflictError);
        setStatus("error");
      });
  }, [enabled, provider]);

  useEffect(() => {
    const serialized = JSON.stringify(workspace);
    if (expectedJson.current === serialized) expectedJson.current = null;
    if (
      !enabled ||
      paused.current ||
      expectedJson.current !== null ||
      completedJson.current === serialized ||
      enqueuedJson.current === serialized
    )
      return;
    timer.current = setTimeout(requestSave, delayMs);
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, [workspace, delayMs, enabled, requestSave, revision]);

  // Page lifecycle. A debounced edit is otherwise lost if the tab is hidden, closed or reloaded
  // during the debounce window: flush it now, and ask before unloading while the latest
  // workspace is not yet confirmed by the provider. Invalid mid-edit input keeps its debounce.
  useEffect(() => {
    if (!enabled) return;
    const flushPending = () => {
      if (validateWorkspace(workspaceRef.current).length > 0) return;
      if (timer.current !== null) clearTimeout(timer.current);
      requestSave();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushPending();
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      flushPending();
      const current = JSON.stringify(workspaceRef.current);
      if (current === completedJson.current || (completedJson.current === null && current === loadedJson.current))
        return;
      event.preventDefault();
      event.returnValue = "";
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", flushPending);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", flushPending);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [enabled, requestSave]);

  const saveNow = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    requestSave();
  }, [requestSave]);
  const isCurrentSaved = !paused.current && status === "saved" && completedJson.current === JSON.stringify(workspace);
  return { status, error, conflict, saveNow, isCurrentSaved };
}
