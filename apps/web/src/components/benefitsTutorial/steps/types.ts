import type { BenefitTarget } from "../../../domain/actions";
import type { BenefitKind } from "../../../store/benefitLink";
import type { estimateAll, TutorialContext, TutorialDraft } from "../tutorialLogic";

export interface StepProps {
  draft: TutorialDraft;
  update: (patch: Partial<TutorialDraft>) => void;
  ctx: TutorialContext;
  /** Estimates for the current draft; null on the steps that do not need them. */
  result: ReturnType<typeof estimateAll> | null;
  /** Which income stream each benefit will be written to on Apply. */
  targets: Record<BenefitKind, BenefitTarget>;
  setTarget: (kind: BenefitKind, target: BenefitTarget) => void;
}

/** Deflates a nominal start-year amount back to today's dollars. */
export function toTodaysDollars(nominal: number, startAge: number, { plan, currentYear, inflation }: StepProps["ctx"]) {
  return nominal / (1 + inflation) ** (plan.profile.birthYear + startAge - currentYear);
}
