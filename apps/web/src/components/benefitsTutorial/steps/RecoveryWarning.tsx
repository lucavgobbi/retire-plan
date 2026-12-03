import { recoveryTaxWarning } from "../tutorialLogic";
import type { StepProps } from "./types";

export function RecoveryWarning({
  draft,
  ctx,
  result,
  targets,
}: Pick<StepProps, "draft" | "ctx" | "result" | "targets">) {
  const oas = result?.oas;
  const warning = oas?.eligible
    ? recoveryTaxWarning(ctx, oas.annualAtStart, {
        oasStartAge: draft.oas.startAge,
        cpp: result?.cpp,
        cppTarget: targets.cpp,
        oasTarget: targets.oas,
      })
    : null;
  return warning?.applies ? (
    <p className="draft-notice" role="status">
      {warning.message}
    </p>
  ) : null;
}
