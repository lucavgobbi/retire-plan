import { useEffect, useMemo, useRef, useState } from "react";
import { focusAfterAction } from "../../components/buttonFocus";
import { ResetRunsButton } from "../../components/ResetRunsButton";
import { IconButton } from "../../components/IconButton";
import { ViewHeader } from "../../components/ViewHeader";
import { DollarBasisControl } from "../../components/DollarBasisControl";
import { displayRun, dollarBasisOf } from "../../domain/todaysDollars";
import type { ProjectionActiveTab } from "../../domain/types";
import { useProjectionRun, useRuns, useWorkspace } from "../../store/api";
import { DashboardSection } from "./DashboardSection";
import { ProjectionTable } from "./ProjectionTable";
import { ProjectionChartsSection, ProjectionTableSection } from "./ProjectionSettings";
import { ProjectionTabs } from "./ProjectionTabs";
import { FailBanner } from "./FailBanner";
import { RunAnalysisSummary } from "./RunAnalysisSummary";
import { CashflowSankey } from "./cashflow/CashflowSankey";
import { resolveSankeyRange, runYearRange } from "./sankeyRange";
import "./projection.css";

type ProjectionTab = Extract<ProjectionActiveTab, "charts" | "cashflow">;

const PROJECTION_TABS: { id: ProjectionTab; label: string }[] = [
  { id: "charts", label: "Charts" },
  { id: "cashflow", label: "Cashflow" },
];

export function ProjectionView() {
  const [jumpAge, setJumpAge] = useState<number | null>(null);
  const [jumpKey, setJumpKey] = useState(0);
  const retirementAgeChangedBySlider = useRef(false);
  const retirementRefreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const workspace = useWorkspace();
  const runs = useRuns();
  const { validationErrors, runError, resetRuns, dispatch } = workspace;
  // Scenario selection is PERSISTED as workspace.projectionScenarioId under the
  // agreed contract: "" (the UI's empty option) is an EXPLICIT base choice,
  // undefined is absence/default (also the base), and any NON-EMPTY string is an
  // actual saved-scenario id — no sentinel id is invented. null is reserved for
  // the CLEAR action. An explicit base choice survives remounts even when the
  // plan's most recent run is a saved-scenario run.
  const planId = workspace.workspace.meta?.id ?? "unsaved";
  const storedScenarioId = workspace.workspace.projectionScenarioId ?? "";
  const { scenarios } = workspace.workspace;
  // Run-analysis disclosure preference: persisted as an explicit boolean
  // (true = collapsed, false = expanded); the field's absence is also expanded.
  const summaryCollapsed = workspace.workspace.projectionRunSummaryCollapsed === true;
  // The shown selection derives DIRECTLY from the persisted preference: a
  // non-empty id must match a CURRENT saved scenario — no view-side run-follow
  // heuristics, since the Provider records the run intent into the preference
  // AT REQUEST TIME. An invalid stored id falls back to the baseline (the
  // empty option), never to some older run; a stale stored id (deleted while
  // mounted, or an import that dropped it) is also persist-cleared below so
  // autosave/exports stop carrying the dead id.
  useEffect(() => {
    if (storedScenarioId === "" || scenarios.some((item) => item.id === storedScenarioId)) return;
    dispatch({ type: "projection/setScenarioId", scenarioId: null });
  }, [storedScenarioId, scenarios, dispatch]);
  const selectedScenario =
    storedScenarioId === "" ? null : (scenarios.find((item) => item.id === storedScenarioId) ?? null);
  const effectiveScenarioId = selectedScenario?.id ?? null;
  const profile = workspace.workspace.plan.profile;
  const hasIncomeEndingAtRetirement = workspace.workspace.plan.incomes.some(
    (income) => income.kind === "employment" && income.endAtRetirement === true,
  );
  const retirementAge = selectedScenario?.overrides.retirementAge ?? workspace.baseScenario.retirementAge;
  const retirementYear = profile.birthYear + retirementAge;
  const retirementAgeMin = Math.min(profile.currentAge, retirementAge);
  const retirementAgeMax = Math.max(profile.currentAge, profile.endAge, retirementAge);
  const setRetirementAge = (age: number) => {
    if (selectedScenario) {
      dispatch({
        type: "scenario/update",
        delta: { ...selectedScenario, overrides: { ...selectedScenario.overrides, retirementAge: age } },
      });
    } else {
      workspace.setBaseScenario({ retirementAge: age });
    }
  };
  const {
    run: nominalRun,
    runProjection,
    stale,
    isRunning,
    runCancelled,
    cancelRun,
  } = useProjectionRun(planId, effectiveScenarioId);
  // Every amount below (tables, charts, Sankey, summaries) reads this one
  // converted run, so the dollar basis applies everywhere at once.
  const { todaysDollars, inflationRate } = dollarBasisOf(workspace.workspace);
  const run = useMemo(
    () => nominalRun && displayRun(nominalRun, { todaysDollars, inflationRate }),
    [nominalRun, todaysDollars, inflationRate],
  );
  const runButton = useRef<HTMLButtonElement>(null);
  const restoreRunFocus = () =>
    focusAfterAction(
      () => runButton.current,
      () => runButton.current?.parentElement,
    );
  const runProjectionRef = useRef(runProjection);
  const cancelRunRef = useRef(cancelRun);
  const isRunningRef = useRef(isRunning);

  useEffect(() => {
    runProjectionRef.current = runProjection;
    cancelRunRef.current = cancelRun;
    isRunningRef.current = isRunning;
  }, [runProjection, cancelRun, isRunning]);

  useEffect(() => {
    if (!retirementAgeChangedBySlider.current) return;
    retirementAgeChangedBySlider.current = false;
    if (!hasIncomeEndingAtRetirement || retirementRefreshTimer.current !== null) return;

    retirementRefreshTimer.current = setTimeout(() => {
      retirementRefreshTimer.current = null;
      if (isRunningRef.current) cancelRunRef.current();
      void runProjectionRef.current();
    }, 150);
  }, [retirementAge, hasIncomeEndingAtRetirement]);

  useEffect(
    () => () => {
      if (retirementRefreshTimer.current !== null) clearTimeout(retirementRefreshTimer.current);
    },
    [],
  );

  // Subtabs: persisted workspace preference (absent = Charts). Switching tabs only
  // changes which mounted panel is exposed — it never dispatches a run.
  const activeTab = workspace.workspace.projectionActiveTab === "cashflow" ? "cashflow" : "charts";
  const setActiveTab = (tab: ProjectionTab) => {
    if (tab === activeTab) return;
    if (tab === "charts") setJumpAge(null);
    dispatch({ type: "projection/setActiveTab", tab });
  };

  const runFailed = run !== null && !run.result.summary.success;
  // The SAME run snapshot birth year feeds the table and the Sankey so calendar
  // years agree everywhere; a run's snapshot wins over the live plan profile.
  const birthYear = run?.birthYear ?? workspace.workspace.plan.profile.birthYear;
  const historicalSourceStartYear =
    run?.analysis?.mode === "historical" ? run.analysis.representativeStartYear : undefined;
  // Sankey period: stored preference resolved against the CURRENT run span.
  // A valid stored range is preserved exactly; out-of-span ranges are clamped for
  // display only — mounting a run never rewrites the persisted preference.
  const sankeyRange = run
    ? resolveSankeyRange(workspace.workspace.projectionSankeyRange, runYearRange(run.result.years, birthYear))
    : null;

  return (
    <section
      id="projection-results"
      tabIndex={-1}
      aria-label="Projection"
      className="projection-view"
      data-active-tab={activeTab}
    >
      <ViewHeader
        eyebrow="RUN RESULTS"
        title="Projection"
        description="See how one scenario affects your income, spending, taxes, and savings over time."
      />
      <section className="panel no-print">
        <header className="section-heading">
          <div>
            <h2>Run settings</h2>
            <p>Choose a scenario and preview how a different retirement age changes the results.</p>
          </div>
        </header>
        <div className="projection-controls" tabIndex={-1}>
          <label className="projection-scenario-control">
            <span className="projection-visually-hidden">Scenario to run</span>
            <select
              aria-label="Scenario to run"
              value={effectiveScenarioId ?? ""}
              disabled={isRunning}
              onChange={(event) => {
                // Persist the RAW option value: "" is the explicit base choice,
                // a non-empty value the saved scenario's own id.
                workspace.dispatch({ type: "projection/setScenarioId", scenarioId: event.currentTarget.value });
              }}
            >
              <option value="">Baseline — working plan with base scenario</option>
              {workspace.workspace.scenarios.map((scenario) => (
                <option key={scenario.id} value={scenario.id}>
                  {scenario.name || scenario.id}
                </option>
              ))}
            </select>
          </label>
          <button
            ref={runButton}
            type="button"
            className="button-primary button-compact"
            onClick={() => {
              void runProjection();
            }}
            disabled={validationErrors.length > 0 || isRunning}
          >
            Run projection
          </button>
          {(runs.length > 0 || isRunning) && (
            <ResetRunsButton
              onReset={() => {
                resetRuns();
                restoreRunFocus();
              }}
            />
          )}
          <div className="projection-quick-preview">
            <label className="projection-quick-preview-control">
              <span>
                Quick preview{" "}
                <output>
                  Age {retirementAge} · {retirementYear}
                </output>
              </span>
              <input
                type="range"
                aria-label="Quick preview retirement age"
                aria-valuetext={`Age ${retirementAge}, ${retirementYear}`}
                min={retirementAgeMin}
                max={retirementAgeMax}
                step={1}
                value={retirementAge}
                disabled={!hasIncomeEndingAtRetirement}
                onChange={(event) => {
                  const age = Number(event.currentTarget.value);
                  if (age === retirementAge) return;
                  retirementAgeChangedBySlider.current = true;
                  setRetirementAge(age);
                }}
              />
            </label>
            <small>Overrides the retirement year used by this projection.</small>
          </div>
        </div>
        {(validationErrors.length > 0 || isRunning || runCancelled || runError) && (
          <div className="projection-feedback no-print">
            {validationErrors.length > 0 && (
              <p className="hint">
                Fix {validationErrors.length} plan validation {validationErrors.length === 1 ? "error" : "errors"} on
                the Plan tab before running.
              </p>
            )}
            {isRunning && (
              <>
                <p role="status" aria-live="polite">
                  Projection running in the background…
                </p>
                <IconButton
                  icon="stop"
                  label="Cancel projection"
                  onClick={() => {
                    cancelRun();
                    restoreRunFocus();
                  }}
                />
              </>
            )}
            {runCancelled && <p role="status">Projection cancelled.</p>}
            {runError && (
              <p role="alert" className="run-error">
                The projection could not run: {runError}
              </p>
            )}
          </div>
        )}

        {!run && (
          <p className="empty-state projection-empty">
            Run the projection to see charts, the year-by-year table and the cashflow diagram.
          </p>
        )}
      </section>

      {run && (
        <>
          {/* Shared run context stays ABOVE the tablist so both subtabs describe
              the same run: stamp, stale notice, fail banner and analysis summary. */}
          <p className="hint run-stamp">
            Results for <strong>{run.scenario.name}</strong>
            {effectiveScenarioId === null
              ? " (baseline)"
              : selectedScenario?.name === run.scenario.name
                ? ""
                : " (saved scenario)"}{" "}
            · Retirement age override: {run.scenario.retirementAge} (year {birthYear + run.scenario.retirementAge}) ·{" "}
            {new Date(run.createdAt).toLocaleString()}.
            {stale && (
              <>
                {" "}
                <strong>Plan or scenario changed since this run —</strong> re-run to refresh.
              </>
            )}
          </p>
          {runFailed && (
            <FailBanner
              summary={run.result.summary}
              terminalAge={run.result.years.at(-1)?.age}
              onJump={(age) => {
                setActiveTab("cashflow");
                setJumpAge(age);
                setJumpKey((key) => key + 1);
              }}
            />
          )}
          {/* Run summary region (ALL modes that have one): RunAnalysisSummary —
              deterministic = "Tax strategy planning comparison", MC = "Monte Carlo
              ensemble", historical = "Historical rolling-window results" — in ONE
              native collapsible, PERSISTED (projectionRunSummaryCollapsed: true =
              collapsed, false = expanded; the field's absence is also expanded).
              onToggle writes the actual state only when it differs — the toggle
              never fires on mount, so nothing clobbers the stored preference. */}
          {(run.analysis !== undefined || run.result.withdrawalPlan !== undefined) && (
            <details
              className="panel"
              open={!summaryCollapsed}
              onToggle={(event) => {
                const collapsed = !event.currentTarget.open;
                if (collapsed === summaryCollapsed) return;
                workspace.dispatch({ type: "projection/setRunSummaryCollapsed", collapsed });
              }}
            >
              <summary className="section-heading disclosure-heading" aria-labelledby="projection-analysis-title">
                <div>
                  <h2 id="projection-analysis-title">Run analysis</h2>
                  <p>Review the modeled outcomes and planning details for this run.</p>
                </div>
                <span className="disclosure-chevron" aria-hidden="true">
                  ›
                </span>
              </summary>
              <RunAnalysisSummary run={run} todaysDollars={todaysDollars} />
              {run.analysis && (
                <p className="hint">
                  Year table audit counts and failures describe the representative path shown below.
                </p>
              )}
            </details>
          )}
          <DollarBasisControl />
          <ProjectionTabs
            prefix="projection"
            label="Projection view"
            tabs={PROJECTION_TABS}
            active={activeTab}
            onSelect={setActiveTab}
          />

          {/* Keep both panels mounted to preserve their local state between tab switches. */}
          <div
            role="tabpanel"
            id="projection-panel-charts"
            aria-labelledby="projection-tab-charts"
            className="projection-panel"
            hidden={activeTab !== "charts"}
          >
            <ProjectionChartsSection>
              <DashboardSection result={run.result} analysis={run.analysis} />
            </ProjectionChartsSection>
          </div>

          <div
            role="tabpanel"
            id="projection-panel-cashflow"
            aria-labelledby="projection-tab-cashflow"
            className="projection-panel"
            hidden={activeTab !== "cashflow"}
          >
            <ProjectionTableSection>
              {(hiddenIds) => (
                <ProjectionTable
                  result={run.result}
                  birthYear={birthYear}
                  historicalSourceStartYear={historicalSourceStartYear}
                  jumpAge={jumpAge}
                  jumpKey={jumpKey}
                  hiddenColumnIds={hiddenIds}
                  visible={activeTab === "cashflow"}
                />
              )}
            </ProjectionTableSection>
            {sankeyRange ? (
              <CashflowSankey
                years={run.result.years}
                birthYear={birthYear}
                range={sankeyRange}
                onRangeChange={(range) => workspace.dispatch({ type: "projection/setSankeyRange", range })}
                showAccounts={workspace.workspace.projectionSankeyShowAccounts === true}
                inflationAdjusted={todaysDollars}
                onShowAccountsChange={(showAccounts) =>
                  workspace.dispatch({ type: "projection/setSankeyShowAccounts", showAccounts })
                }
              />
            ) : (
              <p className="hint">No projection years are available for the cashflow diagram.</p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
