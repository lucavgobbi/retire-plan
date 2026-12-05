import type { CSSProperties } from "react";
import "./rangeSlider.css";

export interface RangeValue {
  start: number;
  end: number;
}

/**
 * One track with two knobs, built from two overlaid native range inputs (so keyboard and screen-reader
 * behaviour stays native). Both inputs span the full range; start is clamped to end and vice versa, equal allowed.
 */
export function RangeSlider({
  min = 0,
  max,
  value,
  onChange,
  startLabel,
  endLabel,
  startText,
  endText,
  disabled = false,
}: {
  min?: number;
  max: number;
  value: RangeValue;
  onChange: (value: RangeValue) => void;
  startLabel: string;
  endLabel: string;
  startText: string;
  endText: string;
  disabled?: boolean;
}) {
  const span = Math.max(max - min, 1);
  const pct = (n: number) => ((n - min) / span) * 100;
  // When the knobs coincide, the one that can still move away must be on top: start in the upper half, end in the lower.
  const startOnTop = value.start === value.end && value.start - min > span / 2;
  return (
    <div
      className="range-slider"
      data-overlap={value.start === value.end ? "true" : undefined}
      style={{ "--range-start": pct(value.start), "--range-end": pct(value.end) } as CSSProperties}
    >
      <div className="range-slider-track" aria-hidden="true">
        <div className="range-slider-fill" />
      </div>
      <input
        type="range"
        className="range-slider-input"
        data-top={startOnTop ? "true" : undefined}
        aria-label={startLabel}
        aria-valuetext={startText}
        min={min}
        max={max}
        step={1}
        value={value.start}
        disabled={disabled}
        onChange={(event) =>
          onChange({ start: Math.min(Number(event.currentTarget.value), value.end), end: value.end })
        }
      />
      <input
        type="range"
        className="range-slider-input"
        aria-label={endLabel}
        aria-valuetext={endText}
        min={min}
        max={max}
        step={1}
        value={value.end}
        disabled={disabled}
        onChange={(event) =>
          onChange({ start: value.start, end: Math.max(Number(event.currentTarget.value), value.start) })
        }
      />
    </div>
  );
}
