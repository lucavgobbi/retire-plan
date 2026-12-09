import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Workspace } from "../store/api";
import { StoreProvider, useWorkspace } from "../store/api";
import { SettingsDialog } from "./SettingsDialog";

const exported = vi.hoisted(() => ({ workspaces: [] as Workspace[] }));
vi.mock("../content/planFileUi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../content/planFileUi")>()),
  ambientDom: () => ({}) as never,
  downloadWorkspaceJson: (workspace: Workspace) => {
    exported.workspaces.push(workspace);
  },
}));

function EditButton() {
  const { dispatch } = useWorkspace();
  return <button onClick={() => dispatch({ type: "plan/setProfile", patch: { endAge: 91 } })}>session edit</button>;
}

describe("SettingsDialog without local saving", () => {
  it("still offers JSON export containing the session edit", () => {
    render(
      <StoreProvider>
        <EditButton />
        <SettingsDialog onClose={() => undefined} />
      </StoreProvider>,
    );
    fireEvent.click(screen.getByText("session edit"));
    fireEvent.click(screen.getByRole("button", { name: "Export JSON" }));
    expect(exported.workspaces).toHaveLength(1);
    expect(exported.workspaces[0]!.plan.profile.endAge).toBe(91);
  });
});
