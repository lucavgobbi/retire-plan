/** Income by source: stacked bands for employment, other, cash interest, CPP, OAS, GIS, tax refunds. */
import { chartAgeDomain, domainOf, fmtTick, H, PAD, W, stackedBandPaths, ticks, xScale, yScale } from "./svg";
import { STACK_COLORS } from "./palette";
import { ChartCrosshair, ChartMarkers, ChartTooltip, stackTops, useChartInteraction } from "./chartInteraction";

interface Point {
  x: number;
  employment: number;
  other: number;
  /** Top-level cash-account interest — a separate source, never merged into `other`. */
  cashInterest: number;
  cpp: number;
  oas: number;
  gis: number;
  /** Non-taxable tax refunds; optional so older callers stack zero. */
  taxRefund?: number;
}

export const INCOME_SOURCE_SERIES = [
  "Employment",
  "Other income",
  "Cash interest",
  "CPP",
  "OAS",
  "GIS",
  "Tax refunds",
] as const;
const SERIES = INCOME_SOURCE_SERIES;

export function IncomeSourcesChart({ points, scalePoints = points }: { points: Point[]; scalePoints?: Point[] }) {
  const xs = points.map((p) => p.x);
  const firstX = xs[0];
  const lastX = xs[xs.length - 1];
  const xDomain = chartAgeDomain(xs, scalePoints, (p) => p.x);
  const it = useChartInteraction(xs, xDomain);
  if (xs.length === 0 || firstX === undefined || lastX === undefined)
    return <svg className="financial-chart" width="100%" viewBox={`0 0 ${W} ${H}`} aria-label="No data" role="img" />;
  const values = (p: Point) => [p.employment, p.other, p.cashInterest, p.cpp, p.oas, p.gis, p.taxRefund ?? 0];
  const totals = scalePoints.map((p) => {
    const parts = values(p);
    return parts.every(Number.isFinite) ? parts.reduce((a, b) => a + b, 0) : NaN;
  });
  const yDomain = domainOf([...totals, 0]);
  const yTicks = ticks(yDomain[0], yDomain[1]);
  const bands = stackedBandPaths(
    xs,
    SERIES.map((_, s) => points.map((p) => values(p)[s] ?? 0)),
    yDomain,
    xDomain,
  );

  return (
    <>
      <svg
        className="financial-chart chart-interactive"
        width="100%"
        viewBox={`0 0 ${W} ${H}`}
        aria-label={`Stacked annual income by source over age: ${SERIES.join(", ")}`}
        role="img"
        {...it.svgProps}
      >
        <title>Income by source over age</title>
        <desc>
          Stacked areas for employment, other income, cash-account interest, CPP, OAS, GIS and tax refunds at each age;
          the shift from employment to public benefits is visible over time.
        </desc>
        {yTicks.map((t) => (
          <g key={t}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={yScale(t, yDomain)}
              y2={yScale(t, yDomain)}
              className="chart-gridline"
            />
            <text x={PAD.left - 6} y={yScale(t, yDomain) + 3} textAnchor="end" className="chart-tick">
              {fmtTick(t)}
            </text>
          </g>
        ))}
        {ticks(xDomain[0], xDomain[1]).map((t) => (
          <text key={t} x={xScale(t, xDomain)} y={H - 6} textAnchor="middle" className="chart-tick">
            {Math.round(t)}
          </text>
        ))}
        {bands.map((d, index) => (
          <path
            key={SERIES[index]}
            d={d}
            fill={STACK_COLORS[index % STACK_COLORS.length]}
            fillOpacity="0.75"
            data-series={SERIES[index]}
          >
            <title>{SERIES[index]}</title>
          </path>
        ))}
        {it.active !== null &&
          (() => {
            const p = points[it.active]!;
            const cx = xScale(p.x, xDomain);
            const tops = stackTops(values(p));
            return (
              <>
                <ChartCrosshair x={cx} />
                <ChartMarkers
                  coords={tops.map((top, s) => ({
                    cx,
                    cy: yScale(top, yDomain),
                    color: STACK_COLORS[s % STACK_COLORS.length]!,
                  }))}
                />
              </>
            );
          })()}
      </svg>
      {it.active !== null &&
        (() => {
          const p = points[it.active]!;
          const parts = values(p);
          return (
            <ChartTooltip
              age={p.x}
              fraction={xScale(p.x, xDomain) / W}
              keyboard={it.keyboard}
              rows={[
                ...SERIES.map((label, s) => ({ label, value: parts[s]! })),
                { label: "Total", value: parts.reduce((a, b) => a + b, 0) },
              ]}
            />
          );
        })()}
    </>
  );
}
