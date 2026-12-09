import type { RunRecord } from "../../domain/types";
import { dollarBasisOf } from "../../domain/todaysDollars";
import { useWorkspace } from "../../store/api";
import { CashflowSankey } from "../projection/cashflow/CashflowSankey";
import { resolveSankeyRange, runYearRange } from "../projection/sankeyRange";

export function ComparisonCashflow({
  scenarios,
  years,
}: {
  scenarios: { run: RunRecord; label: string; color: string; birthYear: number; path: string }[];
  years: number[];
}) {
  const { workspace, dispatch } = useWorkspace();
  const startYear = years[0];
  const endYear = years.at(-1);
  const common = startYear !== undefined && endYear !== undefined ? { startYear, endYear } : null;
  const sharedRange = resolveSankeyRange(workspace.projectionSankeyRange, common);
  return (
    <div className="compare-scenario-grid compare-cashflows" data-scenario-count={scenarios.length}>
      {scenarios.map(({ run, label, color, birthYear, path }) => {
        const range =
          sharedRange ?? resolveSankeyRange(workspace.projectionSankeyRange, runYearRange(run.result.years, birthYear));
        return (
          <section
            className="panel compare-scenario-card"
            aria-label={label}
            key={run.id}
            style={{ borderTopColor: color }}
          >
            <header className="section-heading">
              <div>
                <h2>{label}</h2>
                <p>{path}</p>
              </div>
            </header>
            {range ? (
              <CashflowSankey
                years={run.result.years}
                birthYear={birthYear}
                range={range}
                rangeOptions={sharedRange ? years : undefined}
                onRangeChange={(range) => dispatch({ type: "projection/setSankeyRange", range })}
                showAccounts={workspace.projectionSankeyShowAccounts === true}
                inflationAdjusted={dollarBasisOf(workspace).todaysDollars}
                onShowAccountsChange={(showAccounts) =>
                  dispatch({ type: "projection/setSankeyShowAccounts", showAccounts })
                }
              />
            ) : (
              <p className="hint">No projection years are available for the cashflow diagram.</p>
            )}
          </section>
        );
      })}
    </div>
  );
}
