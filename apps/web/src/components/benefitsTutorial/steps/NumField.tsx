import { useEffect, useId, useRef, useState } from "react";
import { NumberTextInput } from "../../NumberTextInput";

interface NumFieldProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  /** Display scale, e.g. 100 shows a fraction as a percentage. */
  scale?: number;
  /** Bounds in stored units (before `scale` is applied to the displayed number). */
  min?: number;
  max?: number;
  integer?: boolean;
  /** Group digits (money). */
  group?: boolean;
  help?: string;
  /** Label only for assistive technology (table cells). */
  hideLabel?: boolean;
  /** Reports whether the displayed text is currently invalid (and so not committed). */
  onInvalidChange?: (invalid: boolean) => void;
}

function show(value: number, scale: number): string {
  return Number.isFinite(value) ? String(Number((value * scale).toFixed(6))) : "";
}

const EPSILON = 1e-9;

function problem(text: string, { min, max, integer, scale = 1 }: NumFieldProps): string | null {
  const trimmed = text.trim();
  if (trimmed === "") return "Enter a number.";
  const number = Number(trimmed);
  if (!Number.isFinite(number)) return "Enter a valid number.";
  if (integer && !Number.isInteger(number)) return "Enter a whole number.";
  const stored = number / scale;
  if (min !== undefined && Number.isFinite(min) && stored < min - EPSILON) {
    return `Must be at least ${Number((min * scale).toFixed(6))}.`;
  }
  if (max !== undefined && Number.isFinite(max) && stored > max + EPSILON) {
    return `Must be at most ${Number((max * scale).toFixed(6))}.`;
  }
  return scale === 0 ? "Invalid scale." : null;
}

/**
 * Numeric input that keeps its own text while typing and commits to the draft only valid numbers.
 * An invalid draft is flagged with `data-invalid-draft` so the stepper blocks Next, like the setup wizard.
 */
export function NumField(props: NumFieldProps) {
  const { label, value, onChange, scale = 1, group = false, help, hideLabel = false } = props;
  const id = useId();
  const [text, setText] = useState(() => show(value, scale));
  const error = problem(text, props);
  const reportInvalid = useRef(props.onInvalidChange);
  reportInvalid.current = props.onInvalidChange;
  const invalid = error !== null;
  useEffect(() => {
    reportInvalid.current?.(invalid);
  }, [invalid]);
  useEffect(() => () => reportInvalid.current?.(false), []);
  // Re-sync the text only when the committed value changes from outside what was typed.
  useEffect(() => {
    setText((current) =>
      problem(current, props) === null && Math.abs(Number(current) / scale - value) < EPSILON
        ? current
        : show(value, scale),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const described = [help ? `${id}-help` : null, error ? `${id}-error` : null].filter(Boolean).join(" ");
  const input = (
    <NumberTextInput
      id={id}
      aria-label={hideLabel ? label : undefined}
      aria-invalid={error ? true : undefined}
      aria-describedby={described || undefined}
      data-invalid-draft={error ? "" : undefined}
      group={group}
      keepInvalidDraft
      value={text}
      onChange={(next) => {
        setText(next);
        if (problem(next, props) === null) onChange(Number(next) / scale);
      }}
    />
  );
  const errorText = error && (
    <small id={`${id}-error`} className="tutorial-field-error">
      {error}
    </small>
  );
  // Table cells have no visible label, but their error must still be shown and announced.
  if (hideLabel) {
    return (
      <>
        {input}
        {errorText}
      </>
    );
  }
  return (
    <div className="tutorial-field">
      <label htmlFor={id}>{label}</label>
      {help && <small id={`${id}-help`}>{help}</small>}
      {input}
      {errorText}
    </div>
  );
}
