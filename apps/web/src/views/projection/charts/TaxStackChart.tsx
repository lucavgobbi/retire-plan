/**
 * Tax: stacked area of federal + provincial + surtax + oasClawback + the net Ontario
 * health premium and credits (premium − reduction − LIFT, may be negative) over age.
 * The sum of the five bands equals `tax.total`. A negative net band is drawn over the
 * lower bands rather than lowering the silhouette, so a "Total tax" line marks the total.
 */
import {
  chartAgeDomain,
  stackedBandPaths,
  polylinePoints,
  ticks,
  domainOf,
  fmtTick,
  H,
  PAD,
  W,
  xScale,
  yScale,
} from "./svg";
import { PALETTE, STACK_COLORS } from "./palette";
import { ChartCrosshair, ChartMarkers, ChartTooltip, InteractiveChart } from "./chartInteraction";

interface Point {
  x: number;
  federal: number;
  provincial: number;
  surtax: number;
  oasClawback: number;
  /** Ontario health premium − tax reduction − LIFT; negative when credits exceed the premium. */
  ontarioNet: number;
  total: number;
}

const SERIES = ["Federal", "Provincial", "Surtax", "OAS clawback", "Ontario health premium and credits"] as const;

/** Running totals, signed (the net series may dip the stack below the previous band). */
function signedTops(values: number[]): number[] {
  let acc = 0;
  return values.map((v) => (acc += v));
}

export function TaxStackChart({ points, scalePoints = points }: { points: Point[]; scalePoints?: Point[] }) {
  const xs = points.map((p) => p.x);
  const firstX = xs[0];
  const lastX = xs[xs.length - 1];
  const xDomain = chartAgeDomain(xs, scalePoints, (p) => p.x);
  if (xs.length === 0 || firstX === undefined || lastX === undefined)
    return <svg className="financial-chart" width="100%" viewBox={`0 0 ${W} ${H}`} aria-label="No data" role="img" />;
  // Positive bands can stack above `total` when the net Ontario series is negative.
  const yDomain = domainOf(scalePoints.flatMap((p) => [p.total, p.federal + p.provincial + p.surtax + p.oasClawback]));
  const yTicks = ticks(yDomain[0], yDomain[1]);
  const totalLine = polylinePoints(
    points.map((p) => ({ x: p.x, y: p.total })),
    xDomain,
    yDomain,
  );
  const bands = stackedBandPaths(
    xs,
    [
      points.map((p) => p.federal),
      points.map((p) => p.provincial),
      points.map((p) => p.surtax),
      points.map((p) => p.oasClawback),
      points.map((p) => p.ontarioNet),
    ],
    yDomain,
    xDomain,
  );

  return (
    <InteractiveChart
      ages={xs}
      xDomain={xDomain}
      aria-label="Stacked tax components by age: federal, provincial, surtax, OAS clawback and Ontario health premium and credits"
      renderMarkers={(index) => {
        const p = points[index]!;
        const cx = xScale(p.x, xDomain);
        const tops = signedTops([p.federal, p.provincial, p.surtax, p.oasClawback, p.ontarioNet]);
        return (
          <>
            <ChartCrosshair x={cx} />
            <ChartMarkers coords={tops.map((top, s) => ({ cx, cy: yScale(top, yDomain), color: STACK_COLORS[s]! }))} />
          </>
        );
      }}
      renderTooltip={(index, keyboard) => {
        const p = points[index]!;
        return (
          <ChartTooltip
            age={p.x}
            fraction={xScale(p.x, xDomain) / W}
            keyboard={keyboard}
            rows={[
              { label: "Federal", value: p.federal },
              { label: "Provincial", value: p.provincial },
              { label: "Surtax", value: p.surtax },
              { label: "OAS clawback", value: p.oasClawback },
              { label: "Ontario health premium and credits", value: p.ontarioNet },
              { label: "Total tax", value: p.total },
            ]}
          />
        );
      }}
    >
      <title>Tax by component over age</title>
      <desc>
        Stacked areas for federal, provincial, Ontario surtax, OAS clawback and the net Ontario health premium and
        credits at each age. A negative net band is drawn over the lower bands; the Total tax line marks the total
        income tax.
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
        <path key={index} d={d} fill={STACK_COLORS[index]} fillOpacity="0.75" data-series={SERIES[index]} />
      ))}
      <polyline points={totalLine} fill="none" stroke={PALETTE.ink} strokeWidth="2" data-series="Total tax">
        <title>Total tax</title>
      </polyline>
    </InteractiveChart>
  );
}
