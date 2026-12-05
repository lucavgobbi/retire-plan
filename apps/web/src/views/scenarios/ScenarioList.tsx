import { useRef } from "react";
import type { ScenarioBase, ScenarioDelta, WithdrawalStrategy } from "../../domain/types";
import { focusAfterAction, focusAfterRowRemoval } from "../../components/buttonFocus";
import { IconButton } from "../../components/IconButton";
import { useProjectionRun, useWorkspace } from "../../store/api";
import { fmtMoney, fmtPercent } from "../projection/fmt";
import { formatAccountOrder } from "../../domain/accountOrder";
import { ScenarioEditorForm } from "./ScenarioEditorForm";

interface ScenarioSummary {
  success: boolean;
  failureAge?: number;
  finalNetWorth: number;
  worstShortfallAge?: number;
}

export function ScenarioList({
  deltas,
  editingId,
  onEdit,
  addButton,
}: {
  deltas: ScenarioDelta[];
  editingId: string | null;
  onEdit: (id: string | null) => void;
  addButton: React.RefObject<HTMLButtonElement | null>;
}) {
  if (deltas.length === 0 && editingId === null) return null;
  return (
    <ul className="scenario-list" aria-label="Scenario list">
      {deltas.map((delta) => (
        <ScenarioListItem
          key={delta.id}
          delta={delta}
          editing={editingId === delta.id}
          onEdit={onEdit}
          addButton={addButton}
        />
      ))}
    </ul>
  );
}

/** One list item: overrides summary, per-scenario Run (with summary strip), edit/delete. */
export function ScenarioListItem({
  delta,
  editing,
  onEdit,
  addButton,
}: {
  delta: ScenarioDelta;
  editing: boolean;
  onEdit: (id: string | null) => void;
  addButton: React.RefObject<HTMLButtonElement | null>;
}) {
  const { dispatch, workspace, baseScenario, runProjection, runningScenarioRowId } = useWorkspace();
  const { run, error, stale, isRunning, cancelRun } = useProjectionRun(undefined, delta.id);
  const runButton = useRef<HTMLButtonElement>(null);
  const ownsRun = runningScenarioRowId === delta.id;
  // Current cards describe the mode the scenario will actually run with, not just
  // an explicit override: inherited base strategy matters here too.
  const withdrawalStrategy = effectiveWithdrawalStrategy(delta, baseScenario);

  return (
    <li className="scenario-item item-surface" data-inline-edit-row>
      <div className="item-heading">
        <div className="item-title">
          <span className="item-badge">
            {delta.simMode === "montecarlo"
              ? "Monte Carlo"
              : delta.simMode === "historical"
                ? "Historical"
                : "Deterministic"}
          </span>
          <h3>{delta.name}</h3>
        </div>
        <div className="item-actions no-print" tabIndex={-1}>
          <IconButton
            ref={runButton}
            icon="play"
            data-scenario-run
            data-row-focus="alternate"
            label={`Run ${delta.name}`}
            disabled={isRunning}
            onClick={() => {
              void runProjection(delta, "scenario-row");
            }}
          />
          {ownsRun && (
            <IconButton
              icon="stop"
              data-row-focus="alternate"
              label={`Cancel projection for ${delta.name}`}
              onClick={() => {
                cancelRun();
                focusAfterAction(
                  () => runButton.current,
                  () => runButton.current?.parentElement,
                );
              }}
            />
          )}
          {!editing && (
            <IconButton
              icon="pencil"
              label={`Edit ${delta.name}`}
              data-inline-edit-trigger
              data-row-focus="preferred"
              onClick={() => onEdit(delta.id)}
            />
          )}
          <IconButton
            icon="copy"
            data-row-focus="preferred"
            label={`Duplicate ${delta.name}`}
            onClick={() => {
              const copy = duplicateScenario(
                delta,
                workspace.scenarios.map((item) => item.name),
              );
              dispatch({ type: "scenario/add", delta: copy });
              onEdit(copy.id);
            }}
          />
          <IconButton
            icon="trash"
            data-row-focus="destructive"
            label={`Delete ${delta.name}`}
            className="icon-button-danger"
            onClick={(event) => {
              if (window.confirm(`Delete scenario "${delta.name}"? This cannot be undone.`)) {
                const row = event.currentTarget.closest("[data-inline-edit-row]");
                dispatch({ type: "scenario/remove", delta });
                focusAfterRowRemoval(row, () => addButton.current);
              }
            }}
          />
        </div>
      </div>
      {editing ? (
        <ScenarioEditorForm key={delta.id} delta={delta} onDone={() => onEdit(null)} />
      ) : (
        <>
          <p className="item-primary-value">
            <span>Withdrawal mode</span>
            <strong>{withdrawalStrategyLabel(withdrawalStrategy)}</strong>
          </p>
          <p className="hint scenario-overrides">{describeOverrides(delta)}</p>
          {run && run.analysis ? (
            <p className="summary-strip">
              {run.analysis.mode === "historical"
                ? `Historical ${run.analysis.representativeStartYear}–${run.analysis.representativeEndYear} · `
                : "Monte Carlo · "}
              {(run.analysis.successRate * 100).toFixed(1)}% success · final net worth p10{" "}
              {fmtMoney(run.analysis.percentileNetWorth.p10)}, median {fmtMoney(run.analysis.percentileNetWorth.p50)},
              p90 {fmtMoney(run.analysis.percentileNetWorth.p90)}
            </p>
          ) : (
            run && <SummaryStrip summary={run.result.summary} />
          )}
        </>
      )}
      {run && (
        <p className="hint scenario-run-stamp">
          Last run {new Date(run.createdAt).toLocaleString()}.
          {stale && (
            <>
              {" "}
              <strong>Plan or scenario changed since this run —</strong> re-run to refresh.
            </>
          )}
        </p>
      )}
      {error && <p role="alert">The scenario run failed: {error}</p>}
    </li>
  );
}

export function uniqueCopyName(sourceName: string, existingNames: Iterable<string>): string {
  const occupied = new Set([...existingNames].map((name) => name.trim().toLocaleLowerCase()));
  const stem = `Copy of ${sourceName.trim() || "Scenario"}`;
  let name = stem;
  let suffix = 2;
  while (occupied.has(name.toLocaleLowerCase())) name = `${stem} (${suffix++})`;
  return name;
}

export function duplicateScenario(delta: ScenarioDelta, existingNames: Iterable<string>): ScenarioDelta {
  return {
    ...structuredClone(delta),
    id: crypto.randomUUID(),
    name: uniqueCopyName(delta.name, existingNames),
  };
}

export function SummaryStrip({ summary }: { summary: ScenarioSummary }) {
  return (
    <p className="summary-strip">
      {summary.success ? "Success" : `Fails at age ${summary.failureAge ?? "unknown"}`}
      {" · "}
      final net worth {fmtMoney(summary.finalNetWorth)}
      {summary.worstShortfallAge !== undefined && <> · worst shortfall age {summary.worstShortfallAge}</>}
    </p>
  );
}

/** Effective mode for a current scenario: explicit override, then base, then legacy manual. */
export function effectiveWithdrawalStrategy(delta: ScenarioDelta, base: ScenarioBase): WithdrawalStrategy {
  return delta.withdrawalStrategy ?? base.withdrawalStrategy ?? "manual";
}

export function withdrawalStrategyLabel(strategy: WithdrawalStrategy): string {
  return strategy === "tax-minimizing" ? "Tax-minimizing planning" : "Manual account order";
}

export function describeOverrides(delta: ScenarioDelta): string {
  const parts: string[] = [];
  const o = delta.overrides;
  if (delta.benefits) {
    const included = [
      delta.benefits.cpp && "CPP",
      delta.benefits.oas && "OAS",
      delta.benefits.oas && delta.benefits.gis && "GIS",
    ].filter(Boolean);
    parts.push(`benefits ${included.length ? included.join(", ") : "none"}`);
  }
  // Explicit payroll is an override even when it turns both programs off — it
  // differs from absent (inherit the working settings).
  if (delta.payroll) {
    const programs = [delta.payroll.cpp && "CPP", delta.payroll.ei && "EI"].filter(Boolean);
    const optOut = delta.payroll.cppOptOut65to69 ? " · opt-out 65–69" : "";
    parts.push(`payroll ${programs.length ? programs.join(" + ") : "none"}${optOut}`);
  }
  if (delta.withdrawalStrategy === "tax-minimizing") parts.push("tax-minimizing planning");
  else if (delta.withdrawalStrategy === "manual") parts.push("manual withdrawal order");
  if (o.retirementAge !== undefined) parts.push(`retirement age ${o.retirementAge}`);
  if (delta.simMode === "historical") {
    parts.push(`JST historical windows from ${delta.historicalConfig?.startYear ?? "the working setting"}`);
  } else if (o.returnAssumptions) {
    parts.push(
      `returns ${fmtPercent(o.returnAssumptions.equity)} equity, ${fmtPercent(o.returnAssumptions.bond)} bonds, ${fmtPercent(o.returnAssumptions.cash)} cash`,
    );
  }
  if (o.withdrawalOrder) parts.push(`withdrawal order ${formatAccountOrder(o.withdrawalOrder)}`);
  return parts.length === 0 ? "inherits the working scenario (no overrides)" : parts.join(" · ");
}
