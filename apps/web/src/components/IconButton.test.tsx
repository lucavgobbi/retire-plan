import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IconButton } from "./IconButton";

describe("IconButton tooltip", () => {
  it("portals outside a scroller, stays open while hovered, and closes on Escape", () => {
    vi.useFakeTimers();
    try {
      const { container } = render(
        <div style={{ overflow: "auto" }}>
          <IconButton icon="pencil" label="Edit scenario" />
        </div>,
      );
      const button = screen.getByRole("button", { name: "Edit scenario" });
      fireEvent.pointerOver(button);
      const tooltip = screen.getByText("Edit scenario").closest(".icon-tooltip")!;
      expect(tooltip.parentElement).toBe(document.body);
      expect(container.contains(tooltip)).toBe(false);

      vi.spyOn(tooltip, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 10, 100, 30));
      fireEvent.pointerOut(button, { relatedTarget: document.body });
      fireEvent(document.body, new MouseEvent("pointermove", { bubbles: true, clientX: 50, clientY: 20 }));
      act(() => vi.advanceTimersByTime(200));
      expect(screen.getByText("Edit scenario")).toBeTruthy();

      fireEvent.keyDown(document.body, { key: "Escape" });
      expect(screen.queryByText("Edit scenario")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("dismisses on outside activation and lets a button under the label receive the click", () => {
    const onClick = vi.fn();
    render(
      <>
        <IconButton icon="pencil" label="Edit scenario" />
        <button onClick={onClick}>Nearby button</button>
      </>,
    );
    const trigger = screen.getByRole("button", { name: "Edit scenario" });
    const neighbor = screen.getByRole("button", { name: "Nearby button" });
    fireEvent.pointerOver(trigger);
    const tooltip = screen.getByText("Edit scenario").closest(".icon-tooltip")!;
    expect(getComputedStyle(tooltip).pointerEvents).toBe("none");
    vi.spyOn(tooltip, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 10, 100, 30));

    fireEvent.pointerDown(trigger);
    expect(screen.getByText("Edit scenario")).toBeTruthy();
    fireEvent.pointerOut(trigger, { relatedTarget: neighbor });
    fireEvent(neighbor, new MouseEvent("pointermove", { bubbles: true, clientX: 50, clientY: 20 }));
    expect(screen.getByText("Edit scenario")).toBeTruthy();

    expect(fireEvent.pointerDown(neighbor, { clientX: 50, clientY: 20 })).toBe(true);
    expect(screen.queryByText("Edit scenario")).toBeNull();
    fireEvent.click(neighbor, { clientX: 50, clientY: 20 });
    expect(onClick).toHaveBeenCalledTimes(1);

    fireEvent.pointerOver(trigger);
    expect(screen.getByText("Edit scenario")).toBeTruthy();
    fireEvent.click(neighbor);
    expect(screen.queryByText("Edit scenario")).toBeNull();
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("flips and clamps the label inside the enclosing dialog", () => {
    const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.matches("[role=dialog]")) return new DOMRect(100, 130, 440, 250);
      if (this.matches("button")) return new DOMRect(500, 140, 32, 32);
      if (this.matches(".icon-tooltip")) return new DOMRect(0, 0, 150, 32);
      return new DOMRect();
    });
    try {
      render(
        <div role="dialog">
          <IconButton icon="close" label="Close settings" />
        </div>,
      );
      fireEvent.pointerOver(screen.getByRole("button", { name: "Close settings" }));
      const tooltip = screen.getByText("Close settings").closest<HTMLElement>(".icon-tooltip")!;
      expect(tooltip.dataset.placement).toBe("below");
      expect(tooltip.style.left).toBe("382px");
      expect(tooltip.style.top).toBe("172px");
      expect(tooltip.style.getPropertyValue("--tooltip-width")).toBe("424px");
    } finally {
      bounds.mockRestore();
    }
  });

  it("shows the accessible name on keyboard focus and hides the tooltip when disabled", () => {
    const { rerender } = render(<IconButton icon="plus" label="Add mortgage" />);
    const button = screen.getByRole("button", { name: "Add mortgage" });
    act(() => button.focus());
    expect(screen.getByText("Add mortgage")).toBeTruthy();
    rerender(<IconButton icon="plus" label="Add mortgage" disabled />);
    fireEvent.pointerOver(button);
    expect(screen.queryByText("Add mortgage")).toBeNull();
  });
});
