import { useId, useState } from "react";
import { dollarBasisOf } from "../domain/todaysDollars";
import { MAX_INFLATION_RATE, MIN_INFLATION_RATE } from "../storage/schema";
import { useWorkspace } from "../store/api";
import { fmtPercentInput } from "../views/projection/fmt";
import { NumberTextInput, parseNumericText } from "./NumberTextInput";
import "./dollarBasisControl.css";

/** Toggles every projection amount between nominal and today's dollars. */
export function DollarBasisControl() {
  const { workspace, dispatch } = useWorkspace();
  const basis = dollarBasisOf(workspace);
  const [draft, setDraft] = useState(() => fmtPercentInput(basis.inflationRate));
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  const changeRate = (value: string) => {
    setDraft(value);
    const percent = parseNumericText(value);
    if (value.trim() === "" || !Number.isFinite(percent)) {
      setError("Enter an inflation rate.");
      return;
    }
    const rate = percent / 100;
    if (rate < MIN_INFLATION_RATE || rate > MAX_INFLATION_RATE) {
      setError("Inflation must be between −50% and 50%.");
      return;
    }
    setError(null);
    dispatch({ type: "projection/setDollarBasis", todaysDollars: basis.todaysDollars, inflationRate: rate });
  };

  return (
    <div className="dollar-basis" role="group" aria-label="Dollar basis">
      <label className="plan-check">
        <input
          type="checkbox"
          checked={basis.todaysDollars}
          onChange={(event) =>
            dispatch({
              type: "projection/setDollarBasis",
              todaysDollars: event.currentTarget.checked,
              inflationRate: basis.inflationRate,
            })
          }
        />
        Show in today’s dollars
      </label>
      {basis.todaysDollars && (
        <span className="dollar-basis-rate">
          <label htmlFor={`${id}-rate`}>Inflation (% per year)</label>
          <NumberTextInput
            id={`${id}-rate`}
            inputMode="decimal"
            group={false}
            keepInvalidDraft
            value={draft}
            aria-invalid={error !== null}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={changeRate}
          />
        </span>
      )}
      <p className="hint dollar-basis-note">
        {basis.todaysDollars
          ? `Amounts are shown in first-projection-year dollars, discounted ${fmtPercentInput(basis.inflationRate)}% per year.`
          : "Amounts are nominal: each year is shown in that year’s dollars."}
      </p>
      {error && (
        <p className="field-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
