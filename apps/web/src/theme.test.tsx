import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import indexHtml from "../index.html?raw";
import themeCss from "./theme.css?raw";
import { AppShell } from "./App";
import { createMemoryStorageProvider } from "./storage";
import { makeSampleWorkspace } from "./data/samplePlan";
import { StoreProvider } from "./store/api";
import {
  DEFAULT_THEME_PREFERENCE,
  THEME_COLORS,
  THEME_STORAGE_KEY,
  applyTheme,
  initTheme,
  loadThemePreference,
  parseThemePreference,
  resetThemeForTests,
  resolveTheme,
  setThemePreference,
} from "./theme";

type Listener = () => void;

/** Controllable stand-in for matchMedia("(prefers-color-scheme: dark)"). */
function mockSystemScheme(initialDark: boolean) {
  let dark = initialDark;
  const listeners = new Set<Listener>();
  vi.stubGlobal("matchMedia", () => ({
    get matches() {
      return dark;
    },
    addEventListener: (_: string, listener: Listener) => listeners.add(listener),
    removeEventListener: (_: string, listener: Listener) => listeners.delete(listener),
  }));
  return (next: boolean) => {
    dark = next;
    listeners.forEach((listener) => listener());
  };
}

const htmlTheme = () => document.documentElement.dataset.theme;

beforeEach(() => {
  localStorage.clear();
  resetThemeForTests();
  delete document.documentElement.dataset.theme;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("theme preference", () => {
  it("defaults to system and rejects unknown values", () => {
    expect(DEFAULT_THEME_PREFERENCE).toBe("system");
    expect(loadThemePreference()).toBe("system");
    for (const bad of ["sepia", "", "DARK", null, undefined, 3, {}]) expect(parseThemePreference(bad)).toBe("system");
    for (const good of ["system", "light", "dark"] as const) expect(parseThemePreference(good)).toBe(good);
  });

  it("falls back to system when the stored value is corrupt", () => {
    localStorage.setItem(THEME_STORAGE_KEY, "midnight");
    expect(loadThemePreference()).toBe("system");
  });

  it("falls back to system when storage throws", () => {
    expect(
      loadThemePreference({
        getItem: () => {
          throw new Error("blocked");
        },
      }),
    ).toBe("system");
  });

  it("resolves system from the OS scheme and honours explicit choices", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("persists the choice and applies data-theme to <html>", () => {
    mockSystemScheme(false);
    setThemePreference("dark");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(htmlTheme()).toBe("dark");
    setThemePreference("light");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(htmlTheme()).toBe("light");
  });

  it("still applies the choice when storage refuses writes", () => {
    mockSystemScheme(false);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(() => setThemePreference("dark")).not.toThrow();
    expect(htmlTheme()).toBe("dark");
    vi.restoreAllMocks();
  });

  it("initTheme applies the saved choice on startup", () => {
    mockSystemScheme(false);
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    const stop = initTheme();
    expect(htmlTheme()).toBe("dark");
    stop();
  });

  it("system follows live OS changes, but an explicit choice does not", () => {
    const setSystemDark = mockSystemScheme(false);
    const stop = initTheme();
    expect(htmlTheme()).toBe("light");
    act(() => setSystemDark(true));
    expect(htmlTheme()).toBe("dark");
    setThemePreference("light");
    act(() => setSystemDark(false));
    act(() => setSystemDark(true));
    expect(htmlTheme()).toBe("light");
    stop();
    setThemePreference("system");
    act(() => setSystemDark(false));
    expect(htmlTheme()).toBe("dark"); // listener removed: unchanged since the last apply
  });

  it("follows a change made in another tab", () => {
    mockSystemScheme(false);
    const stop = initTheme();
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: THEME_STORAGE_KEY }));
    });
    expect(htmlTheme()).toBe("dark");
    stop();
  });

  it("keeps the dark tokens out of print so paper is always light, without JS", () => {
    // The dark selector must be a child of the screen media rule, and appear only there.
    expect(themeCss).toMatch(/@media screen\s*\{\s*:root\[data-theme="dark"\]\s*\{/);
    expect(themeCss.match(/:root\[data-theme="dark"\]/g)).toHaveLength(1);
  });

  it("keeps the browser chrome colour in step with the resolved theme", () => {
    mockSystemScheme(false);
    document.head.insertAdjacentHTML("beforeend", '<meta name="theme-color" content="#000000" />');
    const meta = () => document.querySelector('meta[name="theme-color"]')?.getAttribute("content");
    setThemePreference("dark");
    expect(meta()).toBe(THEME_COLORS.dark);
    setThemePreference("light");
    expect(meta()).toBe(THEME_COLORS.light);
    document.querySelector('meta[name="theme-color"]')?.remove();
  });

  it("applyTheme works without matchMedia", () => {
    vi.stubGlobal("matchMedia", undefined);
    applyTheme("system");
    expect(htmlTheme()).toBe("light");
  });
});

describe("theme setting in the settings dialog", () => {
  function openSettings() {
    render(
      <StoreProvider initialWorkspace={makeSampleWorkspace()}>
        <AppShell provider={createMemoryStorageProvider()} />
      </StoreProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    return screen.getByRole("dialog", { name: "Settings" });
  }

  it("offers System (selected by default), Light and Dark", () => {
    mockSystemScheme(false);
    const group = within(openSettings()).getByRole("radiogroup", { name: "Theme" });
    const radios = within(group).getAllByRole("radio") as HTMLInputElement[];
    expect(radios.map((radio) => radio.value)).toEqual(["system", "light", "dark"]);
    expect((within(group).getByLabelText("System") as HTMLInputElement).checked).toBe(true);
  });

  it("selecting Dark applies and persists it, and the choice survives reopening", () => {
    mockSystemScheme(false);
    const dialog = openSettings();
    fireEvent.click(within(dialog).getByLabelText("Dark"));
    expect(htmlTheme()).toBe("dark");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect((within(dialog).getByLabelText("Dark") as HTMLInputElement).checked).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect((screen.getByLabelText("Dark") as HTMLInputElement).checked).toBe(true);

    fireEvent.click(screen.getByLabelText("Light"));
    expect(htmlTheme()).toBe("light");
    fireEvent.click(screen.getByLabelText("System"));
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("system");
  });
});

describe("inline bootstrap in index.html", () => {
  const html = indexHtml;
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";

  /** Runs the real inline script against stub browser globals; returns what it applied. */
  function bootstrap({
    stored,
    dark,
    storageThrows = false,
  }: {
    stored?: string;
    dark: boolean;
    storageThrows?: boolean;
  }) {
    const meta = {
      content: "",
      setAttribute(_: string, value: string) {
        this.content = value;
      },
    };
    const root = { dataset: {} as Record<string, string> };
    const doc = { documentElement: root, querySelector: () => meta };
    const storage = {
      getItem: () => {
        if (storageThrows) throw new Error("blocked");
        return stored ?? null;
      },
    };
    const media = () => ({ matches: dark });
    new Function("localStorage", "matchMedia", "document", script)(storage, media, doc);
    return { theme: root.dataset.theme, chrome: meta.content };
  }

  it("is present and ships a light default theme-color", () => {
    expect(script).toContain(THEME_STORAGE_KEY);
    expect(html).toContain('<meta name="theme-color" content="#f2f4f1" />');
  });

  it("applies explicit choices over the system setting, with matching chrome colours", () => {
    expect(bootstrap({ stored: "dark", dark: false })).toEqual({ theme: "dark", chrome: THEME_COLORS.dark });
    expect(bootstrap({ stored: "light", dark: true })).toEqual({ theme: "light", chrome: THEME_COLORS.light });
  });

  it("resolves missing or invalid values from the system setting", () => {
    expect(bootstrap({ dark: true }).theme).toBe("dark");
    expect(bootstrap({ stored: "system", dark: false }).theme).toBe("light");
    expect(bootstrap({ stored: "sepia", dark: true }).theme).toBe("dark");
  });

  it("still follows a dark system when storage reads throw (no light flash)", () => {
    expect(bootstrap({ storageThrows: true, dark: true })).toEqual({ theme: "dark", chrome: THEME_COLORS.dark });
    expect(bootstrap({ storageThrows: true, dark: false }).theme).toBe("light");
  });
});
