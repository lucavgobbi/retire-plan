import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { AddMenu } from "./AddMenu";

const OPTIONS = [
  { value: "a", label: "Alpha" },
  { value: "b", label: "Beta" },
  { value: "c", label: "Gamma" },
] as const;

function setup(onSelect = vi.fn(), onOuterKey = vi.fn()) {
  render(
    <div onKeyDown={onOuterKey}>
      <button type="button">before</button>
      <AddMenu label="Add thing" options={OPTIONS} onSelect={onSelect} />
    </div>,
  );
  return { onSelect, onOuterKey, button: screen.getByRole("button", { name: "Add thing" }) };
}

describe("AddMenu", () => {
  it("is a closed menu button with a tooltip", () => {
    const { button } = setup();
    expect(button.getAttribute("aria-haspopup")).toBe("menu");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.getAttribute("data-tooltip")).toBe("Add thing");
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.pointerOver(button);
    expect(screen.getByText("Add thing")).toBeTruthy();
    fireEvent.click(button);
    expect(screen.queryByText("Add thing")).toBeNull();
  });

  it("opens, focuses the first item, and selects with a click", () => {
    const { button, onSelect } = setup();
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Alpha" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Beta" }));
    expect(onSelect).toHaveBeenCalledWith("b");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it("moves with arrows, Home and End, wrapping around", () => {
    const { button } = setup();
    fireEvent.click(button);
    const menu = screen.getByRole("menu");
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Beta" }));
    fireEvent.keyDown(menu, { key: "End" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Gamma" }));
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Alpha" }));
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Gamma" }));
    fireEvent.keyDown(menu, { key: "Home" });
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Alpha" }));
  });

  it("closes on Escape, refocuses the button and does not propagate", () => {
    const { button, onOuterKey } = setup();
    fireEvent.click(button);
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "Alpha" }), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(onOuterKey).not.toHaveBeenCalled();
  });

  it("closes on Tab and on an outside click", () => {
    const { button } = setup();
    fireEvent.click(button);
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "Alpha" }), { key: "Tab" });
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(button);
    fireEvent.mouseDown(screen.getByRole("button", { name: "before" }));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("does not open when disabled", () => {
    const onSelect = vi.fn();
    render(<AddMenu label="Add thing" options={OPTIONS} onSelect={onSelect} disabled />);
    fireEvent.click(screen.getByRole("button", { name: "Add thing" }));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("adds directly when there are no options", () => {
    expectTypeOf<{ label: string; onSelect: (value: string) => void }>().not.toExtend<Parameters<typeof AddMenu>[0]>();
    const onAdd = vi.fn<() => void>();
    const { rerender } = render(<AddMenu label="Add one" onAdd={onAdd} />);
    const button = screen.getByRole("button", { name: "Add one" });
    expect(button.getAttribute("aria-haspopup")).toBeNull();
    fireEvent.click(button);
    expect(onAdd.mock.calls).toEqual([[]]);
    expect(screen.queryByRole("menu")).toBeNull();
    rerender(<AddMenu label="Add one" options={[]} onAdd={onAdd} />);
    fireEvent.click(button);
    expect(onAdd.mock.calls).toEqual([[], []]);
  });

  it("selects the only option directly", () => {
    const onSelect = vi.fn<(value: "a") => void>();
    render(<AddMenu label="Add Alpha" options={[OPTIONS[0]]} onSelect={onSelect} />);
    const button = screen.getByRole("button", { name: "Add Alpha" });
    expect(button.getAttribute("aria-haspopup")).toBeNull();
    fireEvent.click(button);
    expect(onSelect.mock.calls).toEqual([["a"]]);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
