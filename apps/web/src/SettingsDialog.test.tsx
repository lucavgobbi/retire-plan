import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppShell } from "./App";
import { StoreProvider } from "./store/api";
import { makeSampleWorkspace } from "./data/samplePlan";
import { tabbableElements } from "./components/tabbable";
import { createMemoryStorageProvider } from "./storage";

function openSettings() {
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  return screen.getByRole("dialog", { name: "Settings" });
}

function renderShell() {
  render(
    <StoreProvider initialWorkspace={makeSampleWorkspace()}>
      <AppShell provider={createMemoryStorageProvider()} />
    </StoreProvider>,
  );
}

describe("settings dialog", () => {
  it("hides file and base settings from the Plan tab and shows them in the gear dialog", () => {
    renderShell();
    expect(screen.queryByRole("button", { name: "Export JSON" })).toBeNull();
    expect(screen.queryByLabelText(/Import JSON/)).toBeNull();
    expect(screen.queryByText("Base projection settings")).toBeNull();

    const dialog = openSettings();
    expect(within(dialog).getByRole("button", { name: "Export JSON" })).toBeTruthy();
    expect(within(dialog).getByLabelText(/Import JSON/)).toBeTruthy();
    expect(within(dialog).getByLabelText("Base retirement age")).toBeTruthy();
  });

  it("opens from any tab, not just Plan", () => {
    renderShell();
    fireEvent.click(screen.getByRole("button", { name: "Projection" }));
    const dialog = openSettings();
    expect(within(dialog).getByRole("button", { name: "Export JSON" })).toBeTruthy();
  });

  it("closes on Escape and on the close button", () => {
    renderShell();
    openSettings();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();
    openSettings();
    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));
    expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();
  });

  it("edits base projection settings inside the dialog", () => {
    renderShell();
    const dialog = openSettings();
    const age = within(dialog).getByLabelText("Base retirement age") as HTMLInputElement;
    expect(age.value).toBeTruthy();
    fireEvent.change(age, { target: { value: "63" } });
    expect((within(dialog).getByLabelText("Base retirement age") as HTMLInputElement).value).toBe("63");
  });

  it("keeps focus in an input while editing settings re-renders the shell", () => {
    renderShell();
    const dialog = openSettings();
    const age = within(dialog).getByLabelText("Base retirement age") as HTMLInputElement;
    age.focus();
    fireEvent.change(age, { target: { value: "63" } });
    expect(age.value).toBe("63");
    expect(document.activeElement).toBe(age);
  });

  it("moves focus into the dialog and returns it to the gear button on close", () => {
    renderShell();
    const gear = screen.getByRole("button", { name: "Settings" });
    gear.focus();
    const dialog = openSettings();
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.activeElement).toBe(gear);
    openSettings();
    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));
    expect(document.activeElement).toBe(gear);
  });

  it("makes the rest of the app inert while open and restores it on close", () => {
    renderShell();
    const regions = () => [
      document.querySelector("header.app-header"),
      document.querySelector("nav.main-nav"),
      document.querySelector("main"),
      document.querySelector("footer.app-footer"),
    ];
    expect(regions().every((region) => region && !region.hasAttribute("inert"))).toBe(true);
    const dialog = openSettings();
    expect(regions().every((region) => region?.hasAttribute("inert"))).toBe(true);
    expect(dialog.closest("[inert]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));
    expect(regions().every((region) => region && !region.hasAttribute("inert"))).toBe(true);
  });

  it("traps Tab and Shift+Tab inside the dialog", () => {
    renderShell();
    const dialog = openSettings();
    const controls = tabbableElements(dialog);
    const first = controls[0]!;
    const last = controls.at(-1)!;
    last.focus();
    expect(fireEvent.keyDown(last, { key: "Tab" })).toBe(false);
    expect(document.activeElement).toBe(first);
    first.focus();
    expect(fireEvent.keyDown(first, { key: "Tab", shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(last);
    // Focus that escaped the dialog is pulled back in.
    (screen.getByRole("button", { name: "Run setup wizard" }) as HTMLElement).focus();
    fireEvent.keyDown(document.activeElement!, { key: "Tab" });
    expect(dialog.contains(document.activeElement)).toBe(true);
  });
});
