import { useId, useRef } from "react";
import { MAX_END_AGE } from "@retire-plan/engine";
import { focusAfterAction } from "../../../components/buttonFocus";
import { IconButton } from "../../../components/IconButton";
import { calculateCurrentAge, useWorkspace } from "../../../store/api";
import { NumberTextInput } from "../../../components/NumberTextInput";
import { TextInput, ErrorList, useAutoApplyForm, requiredInteger, ApplyNotice } from "../fields";

export function ProfileEditor() {
  const id = useId();
  const runButton = useRef<HTMLButtonElement>(null);
  const {
    workspace,
    dispatch,
    baseScenario,
    setBaseScenario,
    validationErrors,
    runProjection,
    runError,
    isRunning,
    runCancelled,
    cancelRun,
    calendarYear,
  } = useWorkspace();
  const profile = workspace.plan.profile;
  const { draft, change, errors } = useAutoApplyForm(
    profile,
    (stored) => ({ birthYear: String(stored.birthYear), endAge: String(stored.endAge) }),
    (draft) => {
      const nextErrors: string[] = [];
      const birth = requiredInteger(draft.birthYear, "Birth year", nextErrors, 1);
      const age = calculateCurrentAge(birth, calendarYear);
      if (age <= 0) nextErrors.push(`Birth year must be before ${calendarYear}.`);
      const end = requiredInteger(draft.endAge, "Projection end age", nextErrors, 1);
      if (end <= age) nextErrors.push("Projection end age must be greater than current age.");
      if (end > MAX_END_AGE) nextErrors.push(`Projection end age must be at most ${MAX_END_AGE}.`);
      return { errors: nextErrors, item: { ...profile, birthYear: birth, endAge: end } };
    },
    (patch) => dispatch({ type: "plan/setProfile", patch }),
  );
  const retirement = useAutoApplyForm(
    baseScenario,
    (stored) => ({ retirementAge: String(stored.retirementAge) }),
    (draft) => {
      const errors: string[] = [];
      const retirementAge = requiredInteger(draft.retirementAge, "Retirement age", errors, 1);
      return { errors, item: { ...baseScenario, retirementAge } };
    },
    ({ retirementAge }) => setBaseScenario({ retirementAge }),
  );
  const profileErrors = [...errors, ...retirement.errors];
  const previewAge =
    draft.birthYear.trim() !== "" && Number.isInteger(Number(draft.birthYear))
      ? calculateCurrentAge(Number(draft.birthYear), calendarYear)
      : null;
  return (
    <section className="panel" aria-labelledby={id}>
      <header className="section-heading">
        <div>
          <h2 id={id}>Profile and projection</h2>
          <p>
            Set the starting point and the last age to project. Valid edits apply automatically. Province is Ontario in
            this version.
          </p>
        </div>
      </header>
      <div>
        <div className="plan-fields">
          <TextInput
            label="Birth year"
            value={draft.birthYear}
            min="1"
            step="1"
            onChange={(birthYear) => change({ birthYear })}
            group={false}
          />
          <label className="plan-field">
            <span className="field-label">Current age</span>
            <input
              type="number"
              aria-label="Current age"
              readOnly
              value={previewAge !== null && previewAge > 0 ? previewAge : ""}
              aria-describedby={`${id}-current-age-help`}
            />
            <small id={`${id}-current-age-help`}>Age reached in {calendarYear}, calculated from birth year.</small>
          </label>
          <TextInput
            label="Projection end age"
            value={draft.endAge}
            min="1"
            step="1"
            onChange={(endAge) => change({ endAge })}
          />
          <label className="plan-field">
            <span className="field-label">Province</span>
            <select value="ON" disabled>
              <option value="ON">Ontario (ON)</option>
            </select>
          </label>
          <label className="plan-field">
            <span className="field-label">Retirement age</span>
            <NumberTextInput
              aria-label="Retirement age"
              aria-describedby={`${id}-retirement-age-help`}
              value={retirement.draft.retirementAge}
              step="1"
              min="1"
              group={false}
              onChange={(retirementAge) => retirement.change({ retirementAge })}
            />
            <small id={`${id}-retirement-age-help`}>
              Updates the base projection. Salary set to “Until retirement” ends the year before this age. Fixed end
              ages stay as entered.
            </small>
          </label>
        </div>
        <ErrorList errors={profileErrors} />
        <ApplyNotice errors={profileErrors} />
        <div className="plan-actions" tabIndex={-1}>
          <button
            ref={runButton}
            type="button"
            className="button-primary button-compact"
            disabled={validationErrors.length > 0 || isRunning}
            onClick={() => {
              void runProjection();
            }}
          >
            Run projection
          </button>
          {isRunning && (
            <>
              <span role="status">Projection running in the background…</span>
              <IconButton
                icon="stop"
                label="Cancel projection"
                onClick={() => {
                  cancelRun();
                  focusAfterAction(
                    () => runButton.current,
                    () => runButton.current?.parentElement,
                  );
                }}
              />
            </>
          )}
          {runCancelled && <span role="status">Projection cancelled.</span>}
        </div>
      </div>
      {validationErrors.length > 0 && (
        <div className="plan-errors" role="alert" aria-label="Plan validation errors">
          <strong>Plan needs attention</strong>
          {validationErrors.map((error) => (
            <p key={error}>{error}</p>
          ))}
        </div>
      )}
      {runError && (
        <p role="alert" className="plan-errors">
          {runError}
        </p>
      )}
    </section>
  );
}
