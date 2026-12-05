import { yampeFor, ympeFor } from "@retire-plan/engine";
import { futureEarningsInMode, TUTORIAL_BOUNDS } from "../tutorialLogic";
import { NumField } from "./NumField";
import type { StepProps } from "./types";

const dollars = (amount: number) => `$${Math.round(amount).toLocaleString("en-CA")}`;

export function FutureStep({ draft, update, ctx }: StepProps) {
  const { futureEarnings } = draft;
  const asRatio = "ratioOfYmpe" in futureEarnings;
  const ympe = ympeFor(ctx.currentYear, ctx.data, draft.wageGrowth);
  const yampe = yampeFor(ctx.currentYear, ctx.data, draft.wageGrowth);
  const switchTo = (mode: "annual" | "ratio") => update({ futureEarnings: futureEarningsInMode(draft, mode, ctx) });
  return (
    <div className="tutorial-prose">
      <p>
        Contributions you make until you stop working keep adding to your CPP. We prefilled this from your plan’s
        employment income; change anything that is not right.
      </p>
      <NumField
        label="I plan to stop contributing to CPP at age"
        value={futureEarnings.untilAge}
        integer
        min={TUTORIAL_BOUNDS.untilAge.min}
        max={TUTORIAL_BOUNDS.untilAge.max}
        help="This is the first age you no longer contribute. If your last paid age is 64, enter 65. Contributions end at 70 whatever you enter."
        onChange={(untilAge) => update({ futureEarnings: { ...futureEarnings, untilAge } })}
      />
      <fieldset className="item-surface tutorial-choice">
        <legend>Until then, my earnings are</legend>
        <label>
          <input type="radio" name="future-mode" checked={asRatio} onChange={() => !asRatio && switchTo("ratio")} />
          <span>A share of the maximum pensionable earnings (YMPE)</span>
        </label>
        <label>
          <input type="radio" name="future-mode" checked={!asRatio} onChange={() => asRatio && switchTo("annual")} />
          <span>A yearly dollar amount</span>
        </label>
      </fieldset>
      {"ratioOfYmpe" in futureEarnings ? (
        <NumField
          label="Share of the YMPE (%)"
          value={futureEarnings.ratioOfYmpe}
          scale={100}
          min={TUTORIAL_BOUNDS.earningsRatio.min}
          max={TUTORIAL_BOUNDS.earningsRatio.max}
          help={`100% is the YMPE (${dollars(ympe)} in ${ctx.currentYear}). Earnings between the YMPE and the YAMPE (${dollars(yampe)}) add to the second additional CPP (CPP2), so values above 100% count up to that ceiling.`}
          onChange={(ratioOfYmpe) => update({ futureEarnings: { untilAge: futureEarnings.untilAge, ratioOfYmpe } })}
        />
      ) : (
        <NumField
          label="Yearly earnings in today’s dollars ($)"
          value={futureEarnings.annual}
          group
          min={TUTORIAL_BOUNDS.annualEarnings.min}
          max={TUTORIAL_BOUNDS.annualEarnings.max}
          help={`Earnings between the YMPE (${dollars(ympe)}) and the YAMPE (${dollars(yampe)}) add to CPP2; anything above the YAMPE does not count. The amount grows with the wage growth below.`}
          onChange={(annual) => update({ futureEarnings: { untilAge: futureEarnings.untilAge, annual } })}
        />
      )}
      <NumField
        label="Wage growth per year (%)"
        value={draft.wageGrowth}
        scale={100}
        min={TUTORIAL_BOUNDS.wageGrowth.min}
        max={TUTORIAL_BOUNDS.wageGrowth.max}
        help="Used to project future YMPE values. The default is inflation plus 1%."
        onChange={(wageGrowth) => update({ wageGrowth })}
      />
    </div>
  );
}
