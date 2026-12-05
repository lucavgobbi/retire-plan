import { fmtMoneyDetail } from "../../../views/projection/fmt";
import { breakEven, TUTORIAL_BOUNDS } from "../tutorialLogic";
import { CppStartChart } from "./CppStartChart";
import type { StepProps } from "./types";

const BASELINE_AGE = 65;

/** "age 81 and 3 months" for a break-even age that falls on a whole payment month. */
function fmtAge(age: number): string {
  const years = Math.floor(age + 1e-9);
  const months = Math.round((age - years) * 12);
  return months === 0 ? `age ${years}` : `age ${years} and ${months} ${months === 1 ? "month" : "months"}`;
}

function breakEvenSentence(
  age: number,
  at: number | null | undefined,
  rows: readonly { startAge: number; monthlyTodayDollars: number }[],
): string {
  if (age === BASELINE_AGE) return "Age 65 is the comparison point, so there is no break-even to show for it.";
  const baseline = rows.find(({ startAge }) => startAge === BASELINE_AGE);
  const selected = rows.find(({ startAge }) => startAge === age);
  if (!baseline || !selected) return "There is no age 65 estimate to compare with.";
  const early = age < BASELINE_AGE;
  if (at != null) {
    return early
      ? `Starting at ${age} pays more in total until ${fmtAge(at)}. After that, starting at 65 comes out ahead.`
      : `Waiting until ${age} instead of 65 catches up in total at ${fmtAge(at)}. After that, waiting comes out ahead.`;
  }
  const [earlier, later] = early ? [selected, baseline] : [baseline, selected];
  const earlierCents = Math.round(earlier.monthlyTodayDollars * 100);
  const laterCents = Math.round(later.monthlyTodayDollars * 100);
  const [earlierAge, laterAge] = early ? [age, BASELINE_AGE] : [BASELINE_AGE, age];
  if (earlierCents === laterCents) {
    return `Starting at ${earlierAge} and at ${laterAge} pay the same amount each month, so there is no break-even age.`;
  }
  if (laterCents < earlierCents) {
    return `Starting at ${earlierAge} pays more each month than starting at ${laterAge}, so there is no break-even age.`;
  }
  if (earlierCents <= 0) {
    return `Starting at ${earlierAge} pays nothing, so starting at ${laterAge} pays more from its first payment. There is no break-even age.`;
  }
  return `Starting at ${laterAge} does not catch up with starting at ${earlierAge} by age 100, so there is no break-even age.`;
}

export function CppStartStep({ draft, update, result }: StepProps) {
  const rows = result?.cppByAge ?? [];
  const selected = result?.cpp ?? null;
  const breakEvenAges = breakEven(rows);
  return (
    <div className="tutorial-prose">
      <p>
        Starting CPP before 65 reduces it by 0.6% a month (36% at 60). Starting after 65 increases it by 0.7% a month
        (42% at 70).
      </p>
      <div className="tutorial-field">
        <label htmlFor="tutorial-cpp-age">
          CPP start age: <strong>{draft.cppStartAge}</strong>
        </label>
        <input
          id="tutorial-cpp-age"
          type="range"
          min={TUTORIAL_BOUNDS.cppStartAge.min}
          max={TUTORIAL_BOUNDS.cppStartAge.max}
          step={1}
          value={draft.cppStartAge}
          aria-valuetext={`${draft.cppStartAge} years old`}
          onChange={(event) => update({ cppStartAge: Number(event.currentTarget.value) })}
        />
      </div>
      {result && result.errors.length > 0 && (
        <div className="form-errors" role="alert">
          {result.errors.map((error) => (
            <p key={error}>{error}</p>
          ))}
        </div>
      )}
      {rows.length > 0 && (
        <>
          <CppStartChart series={rows} selectedAge={draft.cppStartAge} />
          <table className="tutorial-table">
            <caption>Monthly CPP by start age</caption>
            <thead>
              <tr>
                <th scope="col">Start age</th>
                <th scope="col">Monthly, in today’s dollars</th>
                <th scope="col">Monthly, in start-year dollars</th>
                <th scope="col">Break-even vs 65</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const breakEvenAge = breakEvenAges[row.startAge];
                return (
                  <tr key={row.startAge} aria-current={row.startAge === draft.cppStartAge ? "true" : undefined}>
                    <th scope="row">{row.startAge}</th>
                    <td>{fmtMoneyDetail(row.monthlyTodayDollars)}</td>
                    <td>{fmtMoneyDetail(row.monthlyAtStart)}</td>
                    <td>
                      {row.startAge === BASELINE_AGE
                        ? "Comparison age"
                        : breakEvenAge == null
                          ? "None"
                          : fmtAge(breakEvenAge)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
      {selected && (
        <section aria-labelledby="tutorial-cpp-parts">
          <h4 id="tutorial-cpp-parts">What makes up the amount at {draft.cppStartAge}</h4>
          <dl className="item-surface tutorial-summary">
            <div>
              <dt>Base CPP</dt>
              <dd>{fmtMoneyDetail(selected.components.base)} / month</dd>
            </div>
            <div>
              <dt>First additional (enhancement)</dt>
              <dd>{fmtMoneyDetail(selected.components.firstAdditional)} / month</dd>
            </div>
            <div>
              <dt>Second additional (CPP2)</dt>
              <dd>{fmtMoneyDetail(selected.components.secondAdditional)} / month</dd>
            </div>
            <div>
              <dt>Start-age adjustment</dt>
              <dd>× {selected.ageFactor.toFixed(3)}</dd>
            </div>
          </dl>
          <p className="tutorial-note">
            Components are in start-year dollars before the start-age adjustment. Today’s dollars at {draft.cppStartAge}
            : {fmtMoneyDetail(selected.monthlyTodayDollars)} / month.
          </p>
          {selected.notes.length > 0 && (
            <ul className="tutorial-note">
              {selected.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </section>
      )}
      {rows.length > 0 && (
        <section aria-labelledby="tutorial-break-even" data-tutorial-slot="break-even">
          <h4 id="tutorial-break-even">Break-even compared with starting at 65</h4>
          <p aria-live="polite">{breakEvenSentence(draft.cppStartAge, breakEvenAges[draft.cppStartAge], rows)}</p>
          <p className="tutorial-note">
            This adds up each month’s payment in today’s dollars and ignores investment returns, taxes, and how long you
            will live. It is a guide, not a prediction.
          </p>
        </section>
      )}
    </div>
  );
}
