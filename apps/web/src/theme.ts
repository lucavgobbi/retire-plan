import { useSyncExternalStore } from "react";

/**
 * Colour theme preference. This is a per-device display setting, so it lives in
 * localStorage rather than the workspace: it is not part of a plan, must not
 * travel in exported/imported plan files, and must be known before the workspace
 * has loaded (the inline script in index.html reads the same key to avoid a
 * flash of the wrong theme).
 */
export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const THEME_PREFERENCES: readonly ThemePreference[] = ["system", "light", "dark"];
export const DEFAULT_THEME_PREFERENCE: ThemePreference = "system";
export const THEME_STORAGE_KEY = "retire-plan:theme";
/** Browser chrome colour per theme (matches --page-bg in theme.css). */
export const THEME_COLORS: Record<ResolvedTheme, string> = { light: "#f2f4f1", dark: "#111816" };
const DARK_QUERY = "(prefers-color-scheme: dark)";

/** Anything that is not a known preference (missing, corrupted, hand-edited) falls back to System. */
export function parseThemePreference(value: unknown): ThemePreference {
  return THEME_PREFERENCES.find((preference) => preference === value) ?? DEFAULT_THEME_PREFERENCE;
}

export function resolveTheme(preference: ThemePreference, systemPrefersDark: boolean): ResolvedTheme {
  if (preference === "system") return systemPrefersDark ? "dark" : "light";
  return preference;
}

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null; // storage disabled (privacy mode, blocked cookies)
  }
}

export function loadThemePreference(storage: Pick<Storage, "getItem"> | null = browserStorage()): ThemePreference {
  try {
    return parseThemePreference(storage?.getItem(THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_THEME_PREFERENCE;
  }
}

function saveThemePreference(preference: ThemePreference, storage: Pick<Storage, "setItem"> | null = browserStorage()) {
  try {
    storage?.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // The choice still applies for this session when storage is unavailable or full.
  }
}

const systemQuery = () => (typeof matchMedia === "function" ? matchMedia(DARK_QUERY) : null);

let current: ThemePreference | null = null;
const listeners = new Set<() => void>();

function currentPreference(): ThemePreference {
  current ??= loadThemePreference();
  return current;
}

/** Sets `data-theme` on <html> to the resolved theme; CSS variables and `color-scheme` follow from it. */
export function applyTheme(preference: ThemePreference = currentPreference()) {
  const resolved = resolveTheme(preference, systemQuery()?.matches ?? false);
  document.documentElement.dataset.theme = resolved;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLORS[resolved]);
}

function update(preference: ThemePreference) {
  current = preference;
  applyTheme(preference);
  listeners.forEach((listener) => listener());
}

/** Persist and apply a new choice. */
export function setThemePreference(preference: ThemePreference) {
  saveThemePreference(preference);
  update(preference);
}

/**
 * Apply the saved theme and keep it in sync with the OS setting and other tabs.
 * Returns a cleanup function. (Printing is always light: the dark tokens are
 * scoped to `@media screen` in theme.css, so no JS is involved.)
 */
export function initTheme(): () => void {
  update(loadThemePreference());
  const query = systemQuery();
  const onSystemChange = () => applyTheme();
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY || event.key === null) update(loadThemePreference());
  };
  query?.addEventListener("change", onSystemChange);
  window.addEventListener("storage", onStorage);
  return () => {
    query?.removeEventListener("change", onSystemChange);
    window.removeEventListener("storage", onStorage);
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useThemePreference(): [ThemePreference, (preference: ThemePreference) => void] {
  return [useSyncExternalStore(subscribe, currentPreference, () => DEFAULT_THEME_PREFERENCE), setThemePreference];
}

/** Test helper: forget the cached preference so the next read hits storage again. */
export function resetThemeForTests() {
  current = null;
}
