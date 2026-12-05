import { GisDeferralCaveat } from "../../../views/plan/BenefitAmountGuide";
import { fmtMoneyDetail, fmtPercent } from "../../../views/projection/fmt";
import { TUTORIAL_BOUNDS } from "../tutorialLogic";
import { NumField } from "./NumField";
import { RecoveryWarning } from "./RecoveryWarning";
import { toTodaysDollars, type StepProps } from "./types";

export function OasStep({ draft, update, ctx, result, targets }: StepProps) {
  const { oas } = draft;
  const estimate = result?.oas ?? null;
  const yearAt = (age: number) => ctx.plan.profile.birthYear + age;
  const setOas = (patch: Partial<typeof oas>) => update({ oas: { ...oas, ...patch } });
  return (
    <div className="tutorial-prose">
      <p>
        OAS is paid from 65 (you can wait until 70 for +0.6% a month) and depends on years of residence in Canada after
        age 18: 40 years earns the full amount.
      </p>
      <NumField
        label="Years lived in Canada between ages 18 and 65"
        value={oas.residenceYearsAt65}
        min={TUTORIAL_BOUNDS.oasResidenceYears.min}
        max={TUTORIAL_BOUNDS.oasResidenceYears.max}
        help="If you still live in Canada, count the years you expect to have by 65. Part years are fine, but only whole years count toward the pension. More than 47 years is treated as 47."
        onChange={(residenceYearsAt65) => setOas({ residenceYearsAt65 })}
      />
      <label className="tutorial-check">
        <input
          type="checkbox"
          checked={oas.livingInCanada}
          onChange={(event) => setOas({ livingInCanada: event.currentTarget.checked })}
        />
        I live in Canada now (and expect to when OAS starts)
      </label>
      <div className="tutorial-field">
        <label htmlFor="tutorial-oas-age">OAS start age</label>
        <select
          id="tutorial-oas-age"
          value={oas.startAge}
          onChange={(event) => setOas({ startAge: Number(event.currentTarget.value) })}
        >
          {Array.from(
            { length: TUTORIAL_BOUNDS.oasStartAge.max - TUTORIAL_BOUNDS.oasStartAge.min + 1 },
            (_, index) => TUTORIAL_BOUNDS.oasStartAge.min + index,
          ).map((age) => (
            <option key={age} value={age}>
              {age}
            </option>
          ))}
        </select>
      </div>
      {result && result.errors.length > 0 && (
        <div className="form-errors" role="alert">
          {result.errors.map((error) => (
            <p key={error}>{error}</p>
          ))}
        </div>
      )}
      {estimate && (
        <section aria-labelledby="tutorial-oas-result">
          <h4 id="tutorial-oas-result">Your estimate</h4>
          <p role="status">
            {estimate.eligible
              ? `You are expected to qualify for ${fmtPercent(estimate.residenceFraction)} of the full OAS pension.`
              : "You do not meet the residence requirement, so no OAS is estimated."}
          </p>
          {estimate.eligible && (
            <>
              <dl className="item-surface tutorial-summary">
                <div>
                  <dt>
                    From age {oas.startAge} ({yearAt(oas.startAge)} dollars)
                  </dt>
                  <dd>
                    {fmtMoneyDetail(estimate.monthlyAtStart)} / month
                    <small>
                      {" "}
                      · {fmtMoneyDetail(toTodaysDollars(estimate.monthlyAtStart, oas.startAge, ctx))} in today’s dollars
                    </small>
                  </dd>
                </div>
                <div>
                  <dt>From age 75 ({yearAt(75)} dollars)</dt>
                  <dd>
                    {fmtMoneyDetail(estimate.monthlyAt75)} / month
                    <small>
                      {" "}
                      · {fmtMoneyDetail(toTodaysDollars(estimate.monthlyAt75, 75, ctx))} in today’s dollars
                    </small>
                  </dd>
                </div>
              </dl>
              <p className="tutorial-note">
                The age 75 amount includes the 10% OAS increase. Apply adds one income stream that rises with inflation
                only, so your projection will not include that increase.
              </p>
            </>
          )}
          {estimate.notes.length > 0 && (
            <ul className="tutorial-note">
              {estimate.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </section>
      )}
      <RecoveryWarning draft={draft} ctx={ctx} result={result} targets={targets} />
      <GisDeferralCaveat />
    </div>
  );
}
