import { useLayoutEffect, useRef, useState, type InputHTMLAttributes } from "react";

/** Keep numeric drafts plain while displaying grouped integer digits. */
export function formatGroupedNumber(value: string): string {
  if (value === "" || value === "-" || value === "." || value === "-.") return value;
  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const dot = unsigned.indexOf(".");
  const integer = dot < 0 ? unsigned : unsigned.slice(0, dot);
  const fraction = dot < 0 ? "" : unsigned.slice(dot);
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${grouped}${fraction}`;
}

/**
 * Strict grammar for a finished numeric draft: plain decimals or explicit
 * scientific notation. `Number()` alone also accepts "0x10", "0b11" and
 * "Infinity"; use this instead when parsing form drafts. Empty or malformed
 * text yields NaN.
 */
export function parseNumericText(raw: string): number {
  const text = raw.trim();
  return /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text) ? Number(text) : NaN;
}

/** Plain numeric grammar for a draft once formatting (commas, spaces, "$") is removed. */
const NUMERIC_DRAFT = /^-?\d*\.?\d*$/;

function stripFormatting(value: string): string {
  return value.replace(/[,\s$]/g, "");
}

function cleanNumericDraft(value: string): string {
  const source = value.replace(/,/g, "");
  // Keep a typed/pasted sign even where it is not allowed. The owning field's
  // validation must reject it; removing it would silently turn -1000 into 1000.
  const negative = source.startsWith("-");
  let result = "";
  let decimal = false;
  for (const char of source) {
    if (char >= "0" && char <= "9") result += char;
    else if (char === "." && !decimal) {
      result += char;
      decimal = true;
    }
  }
  return `${negative ? "-" : ""}${result}`;
}

function semanticLength(value: string, end: number): number {
  return value.slice(0, end).replace(/,/g, "").length;
}

function caretForSemanticLength(value: string, length: number): number {
  if (length <= 0) return 0;
  let count = 0;
  for (let i = 0; i < value.length; i += 1) {
    if (value[i] !== ",") count += 1;
    if (count >= length) return i + 1;
  }
  return value.length;
}

export function NumberTextInput({
  value,
  onChange,
  group = true,
  keepInvalidDraft = false,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange"> & {
  value: string;
  onChange: (value: string) => void;
  group?: boolean;
  /**
   * Opt-in: when the typed/pasted text contains no numeric characters at all
   * (e.g. a pasted "NaN"), the default cleaning collapses it to "", which the
   * owning field cannot distinguish from an intentional blank. Passing the raw
   * text through lets the field's own validation reject it as invalid instead
   * of silently clearing a previously stored value. Off by default so every
   * existing field keeps its cleaning behavior.
   */
  keepInvalidDraft?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const [focused, setFocused] = useState(false);
  // A malformed draft (e.g. a pasted "1e5" or "1.2.3") is shown as typed so its error is visible.
  const display = group && NUMERIC_DRAFT.test(value) ? formatGroupedNumber(value) : value;
  useLayoutEffect(() => {
    if (focused && pendingCaret.current !== null && input.current) {
      const position = caretForSemanticLength(display, pendingCaret.current);
      input.current.setSelectionRange(position, position);
      pendingCaret.current = null;
    }
  }, [display, focused]);

  return (
    <input
      {...props}
      ref={input}
      type="text"
      inputMode="decimal"
      value={display}
      onFocus={(event) => {
        setFocused(true);
        props.onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        props.onBlur?.(event);
      }}
      onChange={(event) => {
        const element = event.currentTarget;
        const caret = semanticLength(element.value, element.selectionStart ?? element.value.length);
        const inputType = (event.nativeEvent as InputEvent).inputType;
        const formatted = stripFormatting(element.value);
        if (!NUMERIC_DRAFT.test(formatted) && inputType !== undefined) {
          // A keystroke that would make the draft malformed is ignored. Pasted or
          // dropped text is kept verbatim so the field reports it instead of silently
          // turning "1e5" into 15 or "1.2.3" into 1.23.
          if (inputType === "insertText") return;
          onChange(element.value);
          return;
        }
        const clean = cleanNumericDraft(element.value);
        pendingCaret.current = caret;
        onChange(keepInvalidDraft && element.value.trim() !== "" && clean === "" ? element.value : clean);
      }}
    />
  );
}
