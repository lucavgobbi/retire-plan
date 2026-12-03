import type { CppEstimate } from "@retire-plan/engine";
import { fmtMoney } from "../../../views/projection/fmt";

const WIDTH = 560;
const HEIGHT = 220;
const PAD = { top: 22, right: 12, bottom: 28, left: 12 };

/**
 * Monthly CPP in today's dollars by start age. The table beside it is the accessible source of the same numbers,
 * so the chart is one labelled image rather than a set of focus stops.
 */
export function CppStartChart({
  series,
  selectedAge,
}: {
  series: readonly Pick<CppEstimate, "startAge" | "monthlyTodayDollars">[];
  selectedAge: number;
}) {
  const max = Math.max(1, ...series.map(({ monthlyTodayDollars }) => monthlyTodayDollars));
  const plotWidth = WIDTH - PAD.left - PAD.right;
  const plotHeight = HEIGHT - PAD.top - PAD.bottom;
  const slot = plotWidth / series.length;
  const selected = series.find(({ startAge }) => startAge === selectedAge);
  const summary = series
    .map(({ startAge, monthlyTodayDollars }) => `${startAge}: ${fmtMoney(monthlyTodayDollars)}`)
    .join(", ");
  return (
    <figure className="tutorial-chart">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`Monthly CPP in today’s dollars by start age. ${selected ? `Selected age ${selectedAge}: ${fmtMoney(selected.monthlyTodayDollars)}. ` : ""}${summary}`}
      >
        <title>Monthly CPP in today’s dollars by start age</title>
        <desc>
          A bar for each start age from {series[0]?.startAge} to {series.at(-1)?.startAge}. The selected age,{" "}
          {selectedAge}, is highlighted. The table below has the same amounts.
        </desc>
        <line
          className="tutorial-chart-axis"
          x1={PAD.left}
          x2={WIDTH - PAD.right}
          y1={HEIGHT - PAD.bottom}
          y2={HEIGHT - PAD.bottom}
        />
        {series.map(({ startAge, monthlyTodayDollars }, index) => {
          const height = (monthlyTodayDollars / max) * plotHeight;
          const x = PAD.left + index * slot + slot * 0.15;
          const center = x + (slot * 0.7) / 2;
          const y = HEIGHT - PAD.bottom - height;
          const isSelected = startAge === selectedAge;
          return (
            <g key={startAge} data-age={startAge} data-selected={isSelected ? "true" : undefined}>
              <rect
                className={isSelected ? "tutorial-chart-bar tutorial-chart-bar-selected" : "tutorial-chart-bar"}
                x={x}
                y={y}
                width={slot * 0.7}
                height={Math.max(0, height)}
                rx={2}
              />
              {isSelected && (
                <text className="tutorial-chart-value" x={center} y={Math.max(12, y - 5)} textAnchor="middle">
                  {fmtMoney(monthlyTodayDollars)}
                </text>
              )}
              <text
                className={isSelected ? "tutorial-chart-tick tutorial-chart-tick-selected" : "tutorial-chart-tick"}
                x={center}
                y={HEIGHT - 8}
                textAnchor="middle"
              >
                {startAge}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className="tutorial-note">
        Monthly CPP in today’s dollars, by the age you start (the table has the same numbers).
      </figcaption>
    </figure>
  );
}
