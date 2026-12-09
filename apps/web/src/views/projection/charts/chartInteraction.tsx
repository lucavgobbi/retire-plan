/**
 * A chart group shares one age selection. Each chart matches that age against its
 * own points, and the source alone shows a tooltip and announces keyboard values.
 * Pointer coordinates map through the rendered SVG and back through its x-scale.
 * Tooltips prefer the right side, flip left when needed, and stay in the viewport.
 */
import { createContext, useContext, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ComponentPropsWithoutRef, Dispatch, ReactNode, SetStateAction } from "react";
import { fmtMoney, fmtPercent, yearForAge } from "../fmt";
import { H, PAD, W } from "./svg";
import "./chartInteraction.css";

/** One tooltip row: the raw series value formatted per `format` — "money" (default;
 * accurate zeros, negatives and currency units), "percent" (0..1 fractions) or
 * "count" (plain integer, e.g. simulated path counts). */
export interface TooltipRow {
  label: string;
  value: number;
  format?: "money" | "percent" | "count";
}

export const ChartScenarioContext = createContext<{ label: string; birthYear: number } | undefined>(undefined);

/** An age selected by a chart within this provider. */
type ChartSelection = { source: string; age: number; keyboard: boolean } | null;
type ChartInteractionState = readonly [ChartSelection, Dispatch<SetStateAction<ChartSelection>>];
const ChartInteractionContext = createContext<ChartInteractionState | null>(null);

export function ChartInteractionProvider({ children }: { children: ReactNode }) {
  const [selection, setSelection] = useState<ChartSelection>(null);
  const value = useMemo<ChartInteractionState>(() => [selection, setSelection], [selection]);
  return <ChartInteractionContext.Provider value={value}>{children}</ChartInteractionContext.Provider>;
}

const PLOT_WIDTH = W - PAD.left - PAD.right;

/** Cumulative stack tops (band upper edges) for marker dots — same NaN-gap rule
 * as `stackedBandPaths`: a non-finite sample makes this and every later top NaN,
 * and `ChartMarkers` omits non-finite coords rather than inventing a zero point. */
export function stackTops(values: number[]): number[] {
  const tops: number[] = [];
  let acc = 0;
  for (const v of values) {
    if (Number.isFinite(v)) acc = v > 0 ? acc + v : acc;
    else acc = NaN;
    tops.push(acc);
  }
  return tops;
}

function nearestIndex(xs: number[], dataX: number): number {
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < xs.length; i++) {
    const d = Math.abs(xs[i]! - dataX);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return best;
}

function useChartInteraction(xs: number[], xDomain: readonly [number, number]) {
  const source = useId();
  const groupSelection = useContext(ChartInteractionContext);
  const localSelection = useState<ChartSelection>(null);
  const [selection, setSelection] = groupSelection ?? localSelection;
  const touching = useRef(false);

  const index = selection ? xs.indexOf(selection.age) : -1;
  const active = index === -1 ? null : index;
  const tooltipIndex = selection?.source === source ? active : null;
  const clear = () => setSelection((current) => (current?.source === source ? null : current));

  // Clear the age when the source chart goes away or its age data changes.
  const agesKey = xs.join(",");
  useLayoutEffect(() => {
    return () => setSelection((current) => (current?.source === source ? null : current));
  }, [agesKey, setSelection, source]);

  const activate = (pointIndex: number, keyboard: boolean) => {
    const age = xs[pointIndex];
    if (age === undefined) return;
    setSelection((current) =>
      current?.source === source && current.age === age && current.keyboard === keyboard
        ? current
        : { source, age, keyboard },
    );
  };

  // Pointer (client px) → viewBox units → data x via the chart's own domain → nearest age.
  const locate = (clientX: number, el: Element) => {
    if (xs.length === 0) return;
    const rect = el.getBoundingClientRect();
    // jsdom/tests report a 0-size box: fall back to the viewBox so dispatched
    // coordinates remain meaningful (clientX is then a viewBox unit).
    const width = rect.width > 0 ? rect.width : W;
    const t = Math.min(1, Math.max(0, (clientX - rect.left) / width));
    const localVB = t * W;
    const [lo, hi] = xDomain;
    const dataX = hi > lo ? lo + ((localVB - PAD.left) / PLOT_WIDTH) * (hi - lo) : (xs[0] ?? 0);
    activate(nearestIndex(xs, dataX), false);
  };

  const move = (delta: number) => {
    const from = active ?? (delta > 0 ? -1 : xs.length);
    activate(Math.min(xs.length - 1, Math.max(0, from + delta)), true);
  };

  const svgProps: ComponentPropsWithoutRef<"svg"> = {
    tabIndex: 0,
    onPointerMove: (event) => {
      if (event.pointerType === "touch" && !touching.current) return; // touch interacts on tap/drag only
      locate(event.clientX, event.currentTarget);
    },
    onPointerDown: (event) => {
      touching.current = event.pointerType === "touch";
      locate(event.clientX, event.currentTarget);
    },
    onPointerUp: () => {
      touching.current = false; // tap keeps the tooltip visible until the next tap / blur
    },
    onPointerCancel: () => {
      touching.current = false;
      clear();
    },
    onPointerLeave: (event) => {
      touching.current = false;
      // Touch fires pointerleave after pointerup — don't dismiss the tapped tooltip.
      if (event.pointerType !== "touch") clear();
    },
    onKeyDown: (event) => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End")
        event.preventDefault();
      if (event.key === "ArrowLeft") {
        move(-1);
      } else if (event.key === "ArrowRight") {
        move(1);
      } else if (event.key === "Home") {
        activate(0, true);
      } else if (event.key === "End") {
        activate(xs.length - 1, true);
      } else if (event.key === "Escape") {
        clear();
      } // dismiss, keep focus
    },
    onFocus: (event) => {
      // A pointer selection may focus the SVG as well. Keep it silent unless focus is keyboard-visible.
      if (tooltipIndex === null || event.currentTarget.matches(":focus-visible")) {
        activate(active ?? 0, true);
      }
    },
    onBlur: clear,
  };

  return { active, tooltipIndex, keyboard: tooltipIndex !== null && selection?.keyboard === true, svgProps };
}

interface InteractiveChartProps extends ComponentPropsWithoutRef<"svg"> {
  ages: number[];
  xDomain: readonly [number, number];
  renderMarkers: (index: number) => ReactNode;
  renderTooltip: (index: number, keyboard: boolean) => ReactNode;
}

/** Receives the plot as stable children so shared selections only update the interaction layer. */
export function InteractiveChart({
  ages,
  xDomain,
  renderMarkers,
  renderTooltip,
  children,
  ...props
}: InteractiveChartProps) {
  const { active, tooltipIndex, keyboard, svgProps } = useChartInteraction(ages, xDomain);
  return (
    <>
      <svg
        className="financial-chart chart-interactive"
        width="100%"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        {...props}
        {...svgProps}
      >
        {children}
        {active !== null && renderMarkers(active)}
      </svg>
      {tooltipIndex !== null && renderTooltip(tooltipIndex, keyboard)}
    </>
  );
}

/** Vertical crosshair at the active age (aria-hidden — decorative reinforcement of the tooltip). */
export function ChartCrosshair({ x }: { x: number }) {
  return (
    <line x1={x} x2={x} y1={PAD.top} y2={H - PAD.bottom} className="chart-interaction-crosshair" aria-hidden="true" />
  );
}

/** Marker dots at series positions for the active age (coords supplied by each chart from its own scales).
 * Non-finite coords are omitted — never fabricated as zero points. */
export function ChartMarkers({ coords }: { coords: { cx: number; cy: number; color: string }[] }) {
  const finite = coords.filter((c) => Number.isFinite(c.cx) && Number.isFinite(c.cy));
  return (
    <>
      {finite.map((c, i) => (
        <circle
          key={i}
          cx={c.cx}
          cy={c.cy}
          r={3.5}
          fill={c.color}
          stroke="var(--surface)"
          strokeWidth={1}
          className="chart-interaction-marker"
          aria-hidden="true"
        />
      ))}
    </>
  );
}

const TOOLTIP_GAP = 8;
const VIEWPORT_GUTTER = 6;

function viewportSpace(viewportWidth: number) {
  return Math.max(0, viewportWidth - 2 * VIEWPORT_GUTTER);
}

/** Returns the tooltip's left edge in plot coordinates, after accounting for the viewport width cap. */
export function placeTooltip({
  anchor,
  plotWidth,
  plotLeft,
  viewportWidth,
  tooltipWidth,
}: {
  anchor: number;
  plotWidth: number;
  plotLeft: number;
  viewportWidth: number;
  tooltipWidth: number;
}): number {
  const space = viewportSpace(viewportWidth);
  const width = Math.min(tooltipWidth, space);
  const right = anchor + TOOLTIP_GAP;
  const left = right + width <= plotWidth ? right : anchor - TOOLTIP_GAP - width;
  const minLeft = VIEWPORT_GUTTER - plotLeft;
  return Math.max(minLeft, Math.min(left, minLeft + space - width));
}

/** Visual tooltip and optional live announcement. A calendar year appears when supplied by the run or scenario. */
export function ChartTooltip({
  age,
  calendarYear,
  rows,
  fraction,
  keyboard,
}: {
  /** Active age (points carry age only — never an invented calendar year). */
  age: number;
  calendarYear?: number;
  rows: TooltipRow[];
  /** Horizontal anchor as a fraction of the plot box width (0..1). */
  fraction: number;
  keyboard: boolean;
}) {
  const tipRef = useRef<HTMLDivElement | null>(null);
  const scenario = useContext(ChartScenarioContext);
  const year = calendarYear ?? (scenario ? yearForAge(scenario.birthYear, age) : undefined);
  const period = year === undefined ? `Age ${age}` : `${year} (age ${age})`;
  const title = scenario ? `${scenario.label} · ${period}` : period;
  const text = (row: TooltipRow) =>
    row.format === "percent"
      ? fmtPercent(row.value)
      : row.format === "count"
        ? Number.isFinite(row.value)
          ? `${row.value}`
          : "—"
        : fmtMoney(row.value);

  const position = useEffectEvent(() => {
    const el = tipRef.current;
    const plot = el?.parentElement;
    if (!el || !plot) return;
    const viewportWidth = document.documentElement.clientWidth;
    el.style.setProperty("--chart-tooltip-available-width", `${viewportSpace(viewportWidth)}px`);
    const plotWidth = plot.clientWidth;
    const left = placeTooltip({
      anchor: fraction * plotWidth,
      plotWidth,
      plotLeft: plot.getBoundingClientRect().left,
      viewportWidth,
      tooltipWidth: el.offsetWidth,
    });
    el.style.left = `${left}px`;
  });

  const visible = rows.length > 0;
  useLayoutEffect(() => {
    position();
  }, [age, fraction, visible]);
  useLayoutEffect(() => {
    const el = tipRef.current;
    const plot = el?.parentElement;
    if (!el || !plot) return;
    const resize = () => position();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : undefined;
    observer?.observe(plot);
    observer?.observe(el);
    window.addEventListener("resize", resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, [visible]);

  if (!visible) return null;

  return (
    <>
      {keyboard && (
        <span className="chart-interaction-live" role="status">
          {`${title}: ${rows.map((row) => `${row.label} ${text(row)}`).join(", ")}`}
        </span>
      )}
      {/* Visual-only card; the live region above carries the announced content. */}
      <div ref={tipRef} className="chart-interaction-tooltip" aria-hidden="true">
        <p className="chart-interaction-tooltip-title">{title}</p>
        <dl>
          {rows.map((row) => (
            <div key={row.label}>
              <dt>{row.label}</dt>
              <dd>{text(row)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </>
  );
}
