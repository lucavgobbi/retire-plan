import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RangeSlider } from "./RangeSlider";

function setup(value = { start: 2, end: 5 }, onChange = vi.fn()) {
  render(
    <RangeSlider
      max={10}
      value={value}
      onChange={onChange}
      startLabel="From"
      endLabel="To"
      startText={`y${value.start}`}
      endText={`y${value.end}`}
    />,
  );
  return {
    onChange,
    start: screen.getByRole<HTMLInputElement>("slider", { name: "From" }),
    end: screen.getByRole<HTMLInputElement>("slider", { name: "To" }),
  };
}

describe("RangeSlider", () => {
  it("renders two full-range sliders with value text", () => {
    const { start, end } = setup();
    expect([start.min, start.max, end.min, end.max]).toEqual(["0", "10", "0", "10"]);
    expect(start.getAttribute("aria-valuetext")).toBe("y2");
    expect(end.getAttribute("aria-valuetext")).toBe("y5");
  });

  it("clamps start to end and end to start", () => {
    const { start, end, onChange } = setup();
    fireEvent.change(start, { target: { value: "8" } });
    expect(onChange).toHaveBeenLastCalledWith({ start: 5, end: 5 });
    fireEvent.change(end, { target: { value: "0" } });
    expect(onChange).toHaveBeenLastCalledWith({ start: 2, end: 2 });
    fireEvent.change(start, { target: { value: "3" } });
    expect(onChange).toHaveBeenLastCalledWith({ start: 3, end: 5 });
  });

  it("raises the knob that can still move when the knobs overlap", () => {
    const high = setup({ start: 9, end: 9 });
    expect(high.start.dataset.top).toBe("true");
  });

  it("leaves the start knob below when overlapping in the lower half", () => {
    const low = setup({ start: 1, end: 1 });
    expect(low.start.dataset.top).toBeUndefined();
  });
});
