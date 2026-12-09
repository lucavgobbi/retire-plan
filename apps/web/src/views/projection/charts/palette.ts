/**
 * The app's chart colors. Values are CSS variables defined in theme.css so every
 * series follows the light/dark theme (dark uses lighter tints that keep >= 3:1
 * contrast against the dark surface). SVG attributes and inline styles accept
 * `var()`; to fade a series pass its opacity separately (`FADED_OPACITY`).
 */
export const PALETTE = {
  ink: "var(--chart-ink)",
  muted: "var(--chart-muted)",
  color1: "var(--chart-1)", // blue — net worth / tfsa / federal
  color2: "var(--chart-2)", // teal — expenses / rrsp / provincial
  color3: "var(--chart-3)", // amber — shortfall / nonreg / surtax
  color4: "var(--chart-4)", // violet — cash / clawback
  color5: "var(--chart-5)", // red — overlay accents
} as const;

export const STACK_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
] as const;

/**
 * Opacity of "faded" marks (withdrawals, debt). Colour and opacity are passed
 * separately (never mixed into one colour string) so no `color-mix()` is needed.
 * 0.75 keeps the composited colour >= 3:1 against both the light and dark plot.
 */
export const FADED_OPACITY = 0.75;
