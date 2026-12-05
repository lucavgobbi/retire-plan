import type { IncomePlan } from "@retire-plan/engine";
import type { BenefitTarget } from "../../../domain/actions";
import type { BenefitKind } from "../../../store/benefitLink";
import { fmtMoney, fmtMoneyDetail } from "../../../views/projection/fmt";
import { applyPreview, benefitTargets } from "../tutorialLogic";
import { RecoveryWarning } from "./RecoveryWarning";
import { toTodaysDollars, type StepProps } from "./types";

const LABEL: Record<BenefitKind, string> = { cpp: "CPP", oas: "OAS" };

const describeStream = (income: IncomePlan, kind: BenefitKind) =>
  `“${income.name?.trim() || LABEL[kind]}” (${fmtMoney(income.annualAmount)} / year from age ${income.startAge})`;

const targetKey = (target: BenefitTarget, hasLinked: boolean) =>
  target.mode === "existing" ? `existing:${target.incomeId}` : target.mode === "linked" && hasLinked ? "linked" : "new";

export function ReviewStep({ draft, ctx, result, targets, setTarget }: StepProps) {
  const cpp = result?.cpp ?? null;
  const oas = result?.oas ?? null;
  const preview = result ? applyPreview(ctx.plan, draft, result, targets) : null;
  const startYear = (age: number) => ctx.plan.profile.birthYear + age;

  const effect = (kind: BenefitKind, startAge: number, annual: number | null): string[] => {
    const outcome = preview?.[kind];
    if (!outcome) return [];
    const label = LABEL[kind];
    const amount = annual === null ? "" : `${fmtMoney(annual)} / year from age ${startAge}`;
    const lines: string[] = [];
    switch (outcome.action) {
      case "update":
        lines.push(`Your ${label} income ${describeStream(outcome.income, kind)} will be updated to ${amount}.`);
        break;
      case "create":
        lines.push(`A new ${label} income of ${amount} will be added.`);
        break;
      case "zero":
        lines.push(`Your ${label} income ${describeStream(outcome.income, kind)} will be set to $0.`);
        break;
      case "none":
        lines.push(`No ${label} income will be added. Your answers are still saved.`);
        break;
    }
    if (outcome.endAgeCleared && outcome.income.endAge !== undefined) {
      lines.push(`Its end age (${outcome.income.endAge}) is before the new start age, so the end age will be removed.`);
    }
    return lines;
  };

  return (
    <div className="tutorial-prose">
      {result && result.errors.length > 0 && (
        <div className="form-errors" role="alert">
          {result.errors.map((error) => (
            <p key={error}>{error}</p>
          ))}
        </div>
      )}
      <section aria-labelledby="tutorial-review-cpp" className="tutorial-review-block">
        <h4 id="tutorial-review-cpp">CPP, starting at {draft.cppStartAge}</h4>
        <dl className="item-surface tutorial-summary">
          <div>
            <dt>Estimate</dt>
            <dd>
              {cpp ? (
                <>
                  {fmtMoneyDetail(cpp.annualAtStart)} / year ({fmtMoneyDetail(cpp.monthlyAtStart)} / month) in{" "}
                  {startYear(draft.cppStartAge)} dollars
                  <small> · {fmtMoneyDetail(cpp.monthlyTodayDollars * 12)} / year in today’s dollars</small>
                </>
              ) : (
                "No estimate"
              )}
            </dd>
          </div>
        </dl>
        <TargetChoice
          kind="cpp"
          ctx={ctx}
          target={targets.cpp}
          onChange={(target) => setTarget("cpp", target)}
          effect={effect("cpp", draft.cppStartAge, cpp?.annualAtStart ?? null)}
        />
      </section>
      <section aria-labelledby="tutorial-review-oas" className="tutorial-review-block">
        <h4 id="tutorial-review-oas">OAS, starting at {draft.oas.startAge}</h4>
        <dl className="item-surface tutorial-summary">
          <div>
            <dt>Estimate</dt>
            <dd>
              {oas?.eligible ? (
                <>
                  {fmtMoneyDetail(oas.annualAtStart)} / year ({fmtMoneyDetail(oas.monthlyAtStart)} / month) in{" "}
                  {startYear(draft.oas.startAge)} dollars
                  <small>
                    {" "}
                    · {fmtMoneyDetail(toTodaysDollars(oas.annualAtStart, draft.oas.startAge, ctx))} / year in today’s
                    dollars
                  </small>
                </>
              ) : (
                "Not eligible with these answers"
              )}
            </dd>
          </div>
        </dl>
        <TargetChoice
          kind="oas"
          ctx={ctx}
          target={targets.oas}
          onChange={(target) => setTarget("oas", target)}
          effect={effect("oas", draft.oas.startAge, oas?.eligible ? oas.annualAtStart : null)}
        />
      </section>
      <RecoveryWarning draft={draft} ctx={ctx} result={result} targets={targets} />
      {draft.noPastContributions && (
        <p className="tutorial-note">
          Assumption: you have no CPP contributions before {ctx.currentYear}, so only your future work counts.
        </p>
      )}
      <p>
        Apply writes the start-year amounts above, raised each year by the assumed inflation of{" "}
        {(ctx.inflation * 100).toFixed(1)}%. Running this again updates the same streams instead of adding new ones.
      </p>
      <p className="tutorial-note">
        OAS becomes one stream that rises with inflation only: the extra 10% from age 75 is not added to your
        projection.
      </p>
      <p className="tutorial-note">
        This is an estimate, not an entitlement decision. Service Canada decides what you are paid. Check your result
        with the{" "}
        <a
          href="https://www.canada.ca/en/services/benefits/publicpensions/cpp/retirement-income-calculator.html"
          target="_blank"
          rel="noreferrer"
        >
          Canadian Retirement Income Calculator
        </a>
        .
      </p>
    </div>
  );
}

function TargetChoice({
  kind,
  ctx,
  target,
  onChange,
  effect,
}: {
  kind: BenefitKind;
  ctx: StepProps["ctx"];
  target: BenefitTarget;
  onChange: (target: BenefitTarget) => void;
  effect: string[];
}) {
  const { linked, unlinkedSameKind } = benefitTargets(ctx.plan, kind);
  const label = LABEL[kind];
  const options = unlinkedSameKind.map((income): { key: string; target: BenefitTarget; text: string } => ({
    key: `existing:${income.id}`,
    target: { mode: "existing", incomeId: income.id },
    text: `Update ${describeStream(income, kind)}`,
  }));
  if (linked) {
    options.unshift({
      key: "linked",
      target: { mode: "linked" },
      text: `Update ${describeStream(linked, kind)}, the stream from your last estimate`,
    });
  }
  options.push({ key: "new", target: { mode: "new" }, text: `Add a new ${label} income` });
  const selected = targetKey(target, linked !== undefined);
  const name = `target-${kind}`;
  return (
    <>
      {options.length > 1 && (
        <fieldset className="item-surface tutorial-choice">
          <legend>Which {label} income should Apply use?</legend>
          {options.map((option) => (
            <label key={option.key}>
              <input
                type="radio"
                name={name}
                checked={selected === option.key}
                onChange={() => onChange(option.target)}
              />
              <span>{option.text}</span>
            </label>
          ))}
        </fieldset>
      )}
      {effect.length > 0 && (
        <div className="tutorial-effect" role="status">
          {effect.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
    </>
  );
}
