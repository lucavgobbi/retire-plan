import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { cppOasData } from "@retire-plan/engine";
import { deepEqual } from "../../domain/deepEqual";
import { useWorkspace } from "../../store/api";
import { trapTab } from "../tabbable";
import "../setupWizard.css";
import "./benefitsTutorial.css";
import { AdjustmentsStep } from "./steps/AdjustmentsStep";
import { CppStartStep } from "./steps/CppStartStep";
import { FutureStep } from "./steps/FutureStep";
import { HistoryStep } from "./steps/HistoryStep";
import { IntroStep } from "./steps/IntroStep";
import { OasStep } from "./steps/OasStep";
import { ReviewStep } from "./steps/ReviewStep";
import type { BenefitTarget } from "../../domain/actions";
import type { BenefitKind } from "../../store/benefitLink";
import type { StepProps } from "./steps/types";
import {
  defaultTarget,
  draftToSaved,
  estimateAll,
  initialDraft,
  stepValidity,
  streamValues,
  type TutorialContext,
  type TutorialDraft,
  type TutorialStepId,
} from "./tutorialLogic";

const STEPS: { id: TutorialStepId; title: string; question: string; Body: (props: StepProps) => ReactElement }[] = [
  { id: "intro", title: "Before you start", question: "Let’s estimate your CPP and OAS.", Body: IntroStep },
  { id: "history", title: "Contribution history", question: "What have you contributed so far?", Body: HistoryStep },
  { id: "future", title: "Future work", question: "When will you stop working?", Body: FutureStep },
  {
    id: "adjustments",
    title: "Optional adjustments",
    question: "Anything that changes the calculation?",
    Body: AdjustmentsStep,
  },
  { id: "cppStart", title: "CPP start age", question: "When should CPP start?", Body: CppStartStep },
  { id: "oas", title: "Old Age Security", question: "What about OAS?", Body: OasStep },
  { id: "review", title: "Review and apply", question: "Ready to use these estimates?", Body: ReviewStep },
];
const FIRST_ESTIMATE_STEP = STEPS.findIndex((step) => step.id === "cppStart");
// The plan has no scenario-wide inflation setting.
const TUTORIAL_INFLATION = 0.02;

interface TutorialProps {
  onClose: () => void;
  /** The income whose form opened the tutorial; Review offers to update it. */
  originIncomeId?: string;
  /** Called after Apply changed the plan, just before the tutorial closes. */
  onApplied?: () => void;
}

export function BenefitsTutorial(props: TutorialProps) {
  return createPortal(<TutorialDialog {...props} />, document.body);
}

function TutorialDialog({ onClose, originIncomeId, onApplied }: TutorialProps) {
  const { workspace, baseScenario, calendarYear, dispatch } = useWorkspace();
  const ids = useId();
  const titleId = `${ids}-title`;
  const introId = `${ids}-intro`;
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  // Set when Close found answers that cannot be saved; offers to discard them.
  const [unsavable, setUnsavable] = useState(false);
  const closed = useRef(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stepTitle = useRef<HTMLParagraphElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const ctx = useMemo<TutorialContext>(
    () => ({
      plan: workspace.plan,
      inflation: TUTORIAL_INFLATION,
      retirementAge: baseScenario.retirementAge,
      currentYear: calendarYear,
      data: cppOasData,
    }),
    [workspace.plan, baseScenario.retirementAge, calendarYear],
  );
  const [initial] = useState(() => initialDraft(ctx));
  const [draft, setDraft] = useState<TutorialDraft>(initial);
  const [targets, setTargets] = useState<Record<BenefitKind, BenefitTarget>>(() => ({
    cpp: defaultTarget(ctx.plan, "cpp", originIncomeId),
    oas: defaultTarget(ctx.plan, "oas", originIncomeId),
  }));
  const result = useMemo(() => (step >= FIRST_ESTIMATE_STEP ? estimateAll(draft, ctx) : null), [draft, ctx, step]);
  const lastStep = step === STEPS.length - 1;
  const current = STEPS[step]!;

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

  const update = (patch: Partial<TutorialDraft>) => {
    setUnsavable(false);
    setDraft((previous) => ({ ...previous, ...patch }));
  };
  const setTarget = (kind: BenefitKind, target: BenefitTarget) =>
    setTargets((previous) => ({ ...previous, [kind]: target }));
  const goTo = (index: number) => {
    setErrors([]);
    setUnsavable(false);
    setStep(index);
  };
  /** A typed value that is not a valid number is not in the draft, so it has to be fixed before leaving the field. */
  const invalidField = () => panel.current?.querySelector<HTMLElement>("[data-invalid-draft]");
  const blockers = () => {
    const invalid = invalidField();
    if (invalid) {
      invalid.focus();
      return true;
    }
    const problems = stepValidity(draft, current.id, ctx);
    setErrors(problems);
    return problems.length > 0;
  };

  const finish = () => {
    if (closed.current) return;
    closed.current = true;
    onClose();
  };

  /**
   * Close saves the visible answers (never the income streams) when they are all valid. Otherwise the dialog
   * stays open and offers to discard them, so edits are never lost silently.
   */
  const close = () => {
    if (closed.current) return;
    const invalid = invalidField();
    if (invalid) {
      setErrors(["One answer on this step is not valid, so it cannot be saved."]);
      setUnsavable(true);
      invalid.focus();
      return;
    }
    if (deepEqual(draft, initial)) {
      finish();
      return;
    }
    const problems = stepValidity(draft, "review", ctx);
    if (problems.length > 0) {
      setErrors([...new Set(problems)]);
      setUnsavable(true);
      return;
    }
    dispatch({ type: "plan/saveBenefitEstimates", estimates: draftToSaved(draft, ctx) });
    finish();
  };

  const apply = () => {
    const firstInvalidStep = STEPS.findIndex(({ id }) => stepValidity(draft, id, ctx).length > 0);
    if (firstInvalidStep >= 0) {
      goTo(firstInvalidStep);
      return;
    }
    const outcome = estimateAll(draft, ctx);
    if (outcome.errors.length > 0 || !outcome.cpp || !outcome.oas) {
      setErrors(
        outcome.errors.length > 0 ? outcome.errors : ["CPP and OAS could not be estimated from these answers."],
      );
      return;
    }
    const saved = draftToSaved(draft, ctx);
    dispatch({
      type: "plan/applyBenefitEstimates",
      cpp: {
        estimate: saved.cpp,
        stream: streamValues(outcome.cpp, draft.cppStartAge, ctx.inflation),
        target: targets.cpp,
      },
      // No stream means "not eligible": the reducer zeroes a chosen stream or only saves the answers.
      oas: {
        estimate: saved.oas,
        ...(outcome.oas.eligible && { stream: streamValues(outcome.oas, draft.oas.startAge, ctx.inflation) }),
        target: targets.oas,
      },
    });
    onApplied?.();
    finish();
  };

  const advance = () => {
    if (blockers()) return;
    if (lastStep) apply();
    else goTo(step + 1);
  };

  const back = () => {
    const invalid = invalidField();
    if (invalid) invalid.focus();
    else goTo(step - 1);
  };

  const handleKeys = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.key === "Escape") {
      // The tutorial can be nested in another dialog; Escape must only ever close (or refuse to close) this one.
      event.preventDefault();
      event.stopPropagation();
      if (!unsavable) close();
    }
    // Tab is trapped here; an enclosing dialog (the setup wizard) must not also try to move focus.
    trapTab(event, event.currentTarget, stepTitle.current);
    if (event.key === "Tab") event.stopPropagation();
  };

  return (
    <dialog
      ref={dialogRef}
      className="panel setup-wizard benefits-tutorial"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={introId}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      onKeyDown={handleKeys}
    >
      <header className="setup-wizard-header">
        <h2 id={titleId}>CPP &amp; OAS estimator</h2>
        <p id={introId}>
          Amounts are in CAD, before tax. Close saves your answers with your plan; only Apply changes your CPP and OAS
          income.
        </p>
        <p ref={stepTitle} className="setup-wizard-progress" tabIndex={-1}>
          Step {step + 1} of {STEPS.length} · {current.title}
        </p>
        <progress className="setup-progress-bar" aria-label="Tutorial progress" value={step + 1} max={STEPS.length} />
      </header>
      <div className="setup-wizard-scroll" ref={scrollArea}>
        <div ref={panel} role="group" aria-label={current.title}>
          <h3 className="setup-question">{current.question}</h3>
          <current.Body
            draft={draft}
            update={update}
            ctx={ctx}
            result={result}
            targets={targets}
            setTarget={setTarget}
          />
        </div>
      </div>
      <footer className="setup-wizard-footer">
        {errors.length > 0 && (
          <div className="form-errors" role="alert">
            {errors.map((error) => (
              <p key={error}>{error}</p>
            ))}
          </div>
        )}
        {unsavable && (
          <p>
            <button type="button" className="button-danger" onClick={finish}>
              Discard changes and close
            </button>
          </p>
        )}
        <p className="tutorial-note">Close saves your answers; it doesn’t change your income.</p>
        <div className="setup-wizard-controls">
          <button type="button" onClick={close}>
            Close
          </button>
          <div>
            {step > 0 && (
              <button type="button" onClick={back}>
                Back
              </button>
            )}
            <button className="button-primary setup-wizard-primary" type="button" onClick={advance}>
              {lastStep ? "Apply to my plan" : "Next"}
            </button>
          </div>
        </div>
      </footer>
    </dialog>
  );
}
