import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { NumberTextInput, parseNumericText } from "./NumberTextInput";

function ControlledNumberInput() {
  const [value, setValue] = useState("-1000");
  return <NumberTextInput aria-label="Amount" value={value} onChange={setValue} />;
}

describe("NumberTextInput caret handling", () => {
  it("keeps the caret at the start after deleting a leading minus", () => {
    render(<ControlledNumberInput />);
    const input = screen.getByRole("textbox", { name: "Amount" }) as HTMLInputElement;
    input.focus();

    fireEvent.change(input, { target: { value: "1000", selectionStart: 0 } });

    expect(input.value).toBe("1,000");
    expect(input.selectionStart).toBe(0);
  });
});

describe("NumberTextInput malformed input", () => {
  function setup(initial = "50") {
    render(<ControlledAmount initial={initial} />);
    return screen.getByRole("textbox", { name: "Amount" }) as HTMLInputElement;
  }
  function ControlledAmount({ initial }: { initial: string }) {
    const [value, setValue] = useState(initial);
    return <NumberTextInput aria-label="Amount" value={value} onChange={setValue} />;
  }
  function input(element: HTMLInputElement, value: string, inputType: string) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(element, value);
    element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType }));
  }

  it("keeps a pasted exponent as typed instead of concatenating digits", () => {
    const element = setup();
    act(() => input(element, "1e5", "insertFromPaste"));
    expect(element.value).toBe("1e5");
  });

  it("keeps pasted duplicate decimals as typed instead of merging them", () => {
    const element = setup();
    act(() => input(element, "1.2.3", "insertFromPaste"));
    expect(element.value).toBe("1.2.3");
  });

  it("still cleans formatted pastes such as $1,234.50", () => {
    const element = setup();
    act(() => input(element, "$1,234.50", "insertFromPaste"));
    expect(element.value).toBe("1,234.50");
  });

  it("ignores a typed keystroke that would make the draft malformed", () => {
    const element = setup("1.5");
    act(() => input(element, "1.5.", "insertText"));
    expect(element.value).toBe("1.5");
    act(() => input(element, "1.5e", "insertText"));
    expect(element.value).toBe("1.5");
  });
});

describe("parseNumericText", () => {
  it.each(["0x10", "0b11", "Infinity", "", "  ", "1,5", "abc", "-"])("rejects %j", (raw) => {
    expect(parseNumericText(raw)).toBeNaN();
  });

  it.each([
    ["5", 5],
    [" -2.5 ", -2.5],
    [".5", 0.5],
    ["1e3", 1000],
  ])("parses %j", (raw, expected) => {
    expect(parseNumericText(raw)).toBe(expected);
  });
});
