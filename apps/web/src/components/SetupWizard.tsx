import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { createEmptyWorkspace, StoreProvider, useWorkspace, type ScenarioBase, type Workspace } from "../store/api";
import { validateWorkspace } from "../storage";
import { BaseScenarioSettings } from "./BaseScenarioSettings";
import { SETUP_TOPICS, SetupProfile, SetupTopicQuestions, type SetupTopic } from "./SetupQuestions";
import "./setupWizard.css";

const STEPS = ["Profile", ...(Object.keys(SETUP_TOPICS) as SetupTopic[]), "Projection settings"] as const;

interface SetupWizardProps {
  startingFresh: boolean;
  workspace: Workspace;
  onCancel: () => void;
  onFinish: (plan: Workspace["plan"], settings: ScenarioBase) => Promise<void>;
}

export function SetupWizard({ workspace, ...props }: SetupWizardProps) {
  const [initialWorkspace] = useState(() => (props.startingFresh ? createEmptyWorkspace() : workspace));
  return createPortal(
    <StoreProvider initialWorkspace={initialWorkspace}>
      <SetupWizardDialog {...props} />
    </StoreProvider>,
    document.body,
  );
}

function SetupWizardDialog({ startingFresh, onCancel, onFinish }: Omit<SetupWizardProps, "workspace">) {
  const { workspace, baseScenario, validationErrors } = useWorkspace();
  const [step, setStep] = useState(0);
  const [furthestStep, setFurthestStep] = useState(0);
  const [adding, setAdding] = useState<Partial<Record<SetupTopic, boolean>>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stepTitle = useRef<HTMLParagraphElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  const stepBody = useRef<HTMLFieldSetElement>(null);
  const lastStep = step === STEPS.length - 1;
  const current = STEPS[step];
  const activeTopic = current === "Profile" || current === "Projection settings" ? undefined : current;
  const nextLabel =
    activeTopic && adding[activeTopic] && (activeTopic !== "Savings" || workspace.plan.accounts.length)
      ? "Add and continue"
      : activeTopic && !workspace.plan[SETUP_TOPICS[activeTopic].section].length
        ? "Skip for now"
        : "Next";

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    return () => {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    };
  }, []);

  useLayoutEffect(() => {
    if (scrollArea.current) scrollArea.current.scrollTop = 0;
    stepTitle.current?.focus();
  }, [step]);

  const goTo = (index: number) => {
    setErrors([]);
    setStep(index);
    setFurthestStep((previous) => Math.max(previous, index));
  };

  const advance = async () => {
    const panel = stepBody.current?.children[step];
    const invalid = panel?.querySelector<HTMLElement>("[data-invalid-draft]");
    if (invalid) {
      const disclosure = invalid.closest("details");
      if (disclosure) disclosure.open = true;
      invalid.focus();
      return;
    }
    if (!lastStep) {
      const entry = panel?.querySelector<HTMLFormElement>("[data-setup-entry]");
      if (entry) {
        entry.requestSubmit();
        return;
      }
      goTo(step + 1);
      return;
    }
    const earlierInvalid = Array.from(stepBody.current?.children ?? []).findIndex((section) =>
      section.querySelector("[data-invalid-draft]"),
    );
    if (earlierInvalid >= 0) {
      goTo(earlierInvalid);
      return;
    }
    const problems = [...new Set([...validationErrors, ...validateWorkspace(workspace)])];
    setErrors(problems);
    if (problems.length > 0) return;
    setSaving(true);
    try {
      await onFinish(workspace.plan, baseScenario);
    } catch (error) {
      setErrors([`Could not save your setup. ${error instanceof Error ? error.message : String(error)}`]);
      setSaving(false);
    }
  };

  const handleKeys = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      if (!saving) onCancel();
    }
    if (event.key !== "Tab") return;
    const controls = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(
        "button, input, select, textarea, a[href], summary, [tabindex='0']",
      ),
    ).filter((element) => {
      if (element.matches(":disabled, input[type='hidden'], [tabindex='-1']") || element.closest("[hidden]"))
        return false;
      for (
        let details = element.closest("details");
        details;
        details = details.parentElement?.closest("details") ?? null
      ) {
        if (!details.open && element !== details.querySelector("summary")) return false;
      }
      return true;
    });
    const next = event.shiftKey ? controls.at(-1) : controls[0];
    const edge = event.shiftKey ? controls[0] : controls.at(-1);
    if (document.activeElement === edge || !controls.some((control) => control === document.activeElement)) {
      event.preventDefault();
      (next ?? stepTitle.current)?.focus();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="setup-wizard"
      aria-modal="true"
      aria-labelledby="setup-wizard-title"
      aria-describedby="setup-wizard-intro"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onCancel();
      }}
      onKeyDown={handleKeys}
    >
      <header className="setup-wizard-header">
        <h2 id="setup-wizard-title">Setup wizard</h2>
        <p id="setup-wizard-intro">
          {startingFresh ? "Set up your retirement plan." : "Review and update your retirement plan."} Amounts are in
          CAD. Changes apply when you finish.
          {startingFresh && " Cancel to explore the sample plan or import a workspace."}
        </p>
        <p ref={stepTitle} className="setup-wizard-progress" tabIndex={-1}>
          Step {step + 1} of {STEPS.length} · {STEPS[step]}
        </p>
        <progress className="setup-progress-bar" aria-label="Setup progress" value={step + 1} max={STEPS.length} />
      </header>
      <div className="setup-wizard-scroll" ref={scrollArea}>
        <fieldset className="setup-wizard-editors" disabled={saving} ref={stepBody}>
          {STEPS.slice(0, furthestStep + 1).map((name, index) => (
            <div key={name} hidden={index !== step} role="group" aria-label={name}>
              <h3 className="setup-question">
                {name === "Profile"
                  ? "Let’s start with your timeline."
                  : name === "Projection settings"
                    ? "Ready to see how your plan might work?"
                    : SETUP_TOPICS[name].question}
              </h3>
              {name === "Profile" ? (
                <SetupProfile fresh={startingFresh} onContinue={() => goTo(index + 1)} />
              ) : name === "Projection settings" ? (
                <>
                  <p className="setup-lead">
                    Finish to save your answers, then choose Run projection on the Plan page to see the results. You can
                    come back and refine any estimate.
                  </p>
                  <dl className="setup-review">
                    <div>
                      <dt>Retirement age</dt>
                      <dd>{baseScenario.retirementAge}</dd>
                    </div>
                    <div>
                      <dt>Last age projected</dt>
                      <dd>{workspace.plan.profile.endAge}</dd>
                    </div>
                    <div>
                      <dt>Investment returns</dt>
                      <dd>
                        {baseScenario.simMode === "montecarlo"
                          ? "Simulated paths"
                          : baseScenario.simMode === "historical"
                            ? "Historical returns"
                            : "Fixed assumptions"}
                      </dd>
                    </div>
                  </dl>
                  <details className="setup-details">
                    <summary>Review investment assumptions, benefits, and withdrawals</summary>
                    <BaseScenarioSettings setup />
                  </details>
                </>
              ) : (
                <SetupTopicQuestions
                  topic={name}
                  adding={adding[name] ?? false}
                  onAdd={() => setAdding((entries) => ({ ...entries, [name]: true }))}
                  onClose={() => setAdding((entries) => ({ ...entries, [name]: false }))}
                  onContinue={() => goTo(index + 1)}
                />
              )}
            </div>
          ))}
        </fieldset>
      </div>
      <footer className="setup-wizard-footer">
        {errors.length > 0 && (
          <div className="form-errors" role="alert">
            {errors.map((error) => (
              <p key={error}>{error}</p>
            ))}
          </div>
        )}
        <div className="setup-wizard-controls">
          <button type="button" disabled={saving} onClick={onCancel}>
            Cancel
          </button>
          <div>
            {step > 0 && (
              <button type="button" disabled={saving} onClick={() => goTo(step - 1)}>
                Back
              </button>
            )}
            <button className="setup-wizard-primary" type="button" disabled={saving} onClick={() => void advance()}>
              {saving ? "Saving…" : lastStep ? "Finish" : nextLabel}
            </button>
          </div>
        </div>
        {saving && (
          <p className="setup-wizard-saving" role="status">
            Saving your setup…
          </p>
        )}
      </footer>
    </dialog>
  );
}
