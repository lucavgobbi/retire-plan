import { useRef, useState } from "react";
import { focusAfterAction } from "../../components/buttonFocus";
import { IconButton } from "../../components/IconButton";
import { AddMenu } from "../../components/AddMenu";
import { ViewHeader } from "../../components/ViewHeader";
import { useWorkspace } from "../../store/api";
import { ScenarioEditorForm } from "./ScenarioEditorForm";
import { ScenarioList } from "./ScenarioList";
import "./scenarios.css";

/**
 * Default (zero-prop) scenarios view: manage ScenarioDeltas (app-layer deltas on the
 * Plan-view working scenario) and run any of them. Engine `Scenario` objects are
 * resolved at run time by resolveScenario (domain/scenario.ts) inside the store.
 */
export function ScenariosView() {
  const { workspace, isRunning, runningScenarioRowId, cancelRun } = useWorkspace();
  const section = useRef<HTMLElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const showEditor = creating;
  const runningOutsideRows = isRunning && !workspace.scenarios.some(({ id }) => id === runningScenarioRowId);

  return (
    <div className="scenarios-view">
      <ViewHeader
        eyebrow="WHAT-IF OVERRIDES"
        title="Scenarios"
        description="Try different retirement ages, investment returns, or withdrawal orders."
      />
      <section ref={section} aria-label="Scenarios" className="panel">
        <header className="section-heading">
          <div>
            <h2>Saved scenarios</h2>
            <p>Each scenario inherits your base settings for options you leave unchanged.</p>
          </div>
          <div className="no-print">
            <AddMenu
              ref={addButton}
              label="New scenario"
              onAdd={() => {
                setEditingId(null);
                setCreating(true);
              }}
            />
          </div>
        </header>

        {runningOutsideRows && (
          <div className="button-row">
            <span role="status">Projection running in the background…</span>
            <IconButton
              icon="stop"
              label="Cancel projection"
              onClick={() => {
                cancelRun();
                focusAfterAction(
                  () => section.current?.querySelector<HTMLElement>("[data-scenario-run]:enabled"),
                  () => addButton.current,
                );
              }}
            />
          </div>
        )}
        {workspace.scenarios.length === 0 && !showEditor && (
          <p className="empty-state">
            No scenarios yet. A scenario is a set of overrides on the plan's working scenario (retirement age, return
            assumptions, withdrawal order) — the engine-ready Scenario is resolved when the run is dispatched.
          </p>
        )}

        {showEditor ? (
          <ScenarioEditorForm
            key="new"
            delta={null}
            onDone={() => {
              setCreating(false);
              setEditingId(null);
              focusAfterAction(() => addButton.current);
            }}
          />
        ) : null}

        <ScenarioList
          deltas={workspace.scenarios}
          addButton={addButton}
          editingId={editingId}
          onEdit={(id) => {
            setCreating(false);
            setEditingId(id);
          }}
        />
      </section>
    </div>
  );
}
