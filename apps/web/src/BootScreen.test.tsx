import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { BootScreen } from "./BootScreen";
import { createMemoryStorageProvider } from "./storage";
import { makeSampleWorkspace } from "./data/samplePlan";

describe("BootScreen recovery options", () => {
  it("explains a row from a newer RetirePlan and offers only raw download or session-only use", () => {
    render(
      <BootScreen
        boot={{ kind: "recoverable", offered: makeSampleWorkspace(), newerVersion: 99 }}
        storageProvider={createMemoryStorageProvider()}
        onReady={() => undefined}
      />,
    );
    expect(screen.getByRole("alert").textContent).toMatch(/saved by a newer version of RetirePlan/);
    expect(screen.queryByRole("button", { name: "Restore previous workspace" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Start with the sample plan" })).toBeNull();
    expect(screen.getByRole("button", { name: "Download current data as JSON" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Continue without local saving" })).toBeTruthy();
  });

  it("keeps the replacement options for an unreadable row without a newer version", () => {
    render(
      <BootScreen
        boot={{ kind: "recoverable", offered: makeSampleWorkspace() }}
        storageProvider={createMemoryStorageProvider()}
        onReady={() => undefined}
      />,
    );
    expect(screen.getByRole("alert").textContent).toMatch(/could not be read/);
    expect(screen.getByRole("button", { name: "Restore previous workspace" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start with the sample plan" })).toBeTruthy();
  });
});
