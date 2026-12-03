import type { IncomePlan, Plan } from "../domain/types";

export type BenefitKind = "cpp" | "oas";

export function resolveBenefitLink(plan: Plan, kind: BenefitKind): IncomePlan | undefined {
  return findBenefitIncome(plan, kind, plan.benefitEstimates?.[kind]?.incomeId);
}

export function findBenefitIncome(plan: Plan, kind: BenefitKind, incomeId: string | undefined): IncomePlan | undefined {
  if (incomeId === undefined) return undefined;
  // A duplicate ID in an imported plan makes the target ambiguous, even if only one match has the expected kind.
  const matches = plan.incomes.filter((item) => item.id === incomeId);
  const [income] = matches;
  return matches.length === 1 && income?.kind === kind ? income : undefined;
}
