import { useCallback, useMemo, useRef, useState } from "react";
import { focusAfterRowRemoval } from "../../buttonFocus";
import { IconButton } from "../../IconButton";
import { AddMenu } from "../../AddMenu";
import { fmtMoneyDetail } from "../../../views/projection/fmt";
import { childRearingEffect, TUTORIAL_BOUNDS } from "../tutorialLogic";
import { NumField } from "./NumField";
import type { StepProps } from "./types";

/** New rows start a few years back, where child-rearing months are most likely to still count. */
const DEFAULT_CHILD_AGE = 5;

export function AdjustmentsStep({ draft, update, ctx }: StepProps) {
  const { birthYear } = ctx.plan.profile;
  const { minimumCaregiverAge, maxChildren } = TUTORIAL_BOUNDS.childRearing;
  const minYear = birthYear + minimumCaregiverAge;
  const nextKey = useRef(0);
  const addButton = useRef<HTMLButtonElement>(null);
  // Rows have no id of their own; stable keys keep each field's typed text with its row when another row is removed.
  const [keys, setKeys] = useState(() => draft.childRearing.map(() => nextKey.current++));
  // Keys of rows whose displayed birth year is invalid: those edits are not in the draft, so the effect would be stale.
  const [invalidKeys, setInvalidKeys] = useState<ReadonlySet<number>>(() => new Set());
  const setInvalid = useCallback((key: number, invalid: boolean) => {
    setInvalidKeys((previous) => {
      if (previous.has(key) === invalid) return previous;
      const next = new Set(previous);
      if (invalid) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  const children = draft.childRearing;
  const hasCaregiver = children.some((child) => child.primaryCaregiver);
  const yearsInvalid = invalidKeys.size > 0;
  const effect = useMemo(
    () => (hasCaregiver && !yearsInvalid ? childRearingEffect(draft, ctx) : null),
    [hasCaregiver, yearsInvalid, draft, ctx],
  );
  const raise = effect ? effect.monthlyWith - effect.monthlyWithout : 0;

  const patchChild = (index: number, patch: Partial<(typeof children)[number]>) =>
    update({ childRearing: children.map((child, at) => (at === index ? { ...child, ...patch } : child)) });
  const addChild = () => {
    const key = nextKey.current++;
    setKeys((previous) => [...previous, key]);
    update({
      childRearing: [
        ...children,
        {
          childBirthYear: Math.min(ctx.currentYear, Math.max(minYear, ctx.currentYear - DEFAULT_CHILD_AGE)),
          primaryCaregiver: true,
        },
      ],
    });
  };
  const removeChild = (index: number) => {
    setKeys((previous) => previous.filter((_, at) => at !== index));
    update({ childRearing: children.filter((_, at) => at !== index) });
  };

  return (
    <div className="tutorial-prose">
      <p>A few situations change how CPP is calculated.</p>
      <section aria-labelledby="tutorial-child-rearing" data-tutorial-slot="child-rearing">
        <header className="section-heading">
          <div>
            <h4 id="tutorial-child-rearing">Child-rearing years</h4>
            <p>
              If you were the main caregiver of a child under 7, those months can be left out of your CPP average when
              you earned little or nothing. This only applies when it helps your estimate, and it can also add to the
              enhanced part of CPP. Add each child you raised and tick the box if you were the primary caregiver.
              Children you leave unchecked are not used in the estimate and are not saved.
            </p>
          </div>
          <AddMenu ref={addButton} label="Add a child" onAdd={addChild} disabled={children.length >= maxChildren} />
        </header>
        {children.length === 0 ? (
          <p className="empty-state">No children added. Skip this if it doesn’t apply to you.</p>
        ) : (
          <ul className="tutorial-children" aria-label="Children">
            {children.map((child, index) => (
              <li key={keys[index] ?? index} className="item-surface tutorial-child">
                <NumField
                  label={`Child ${index + 1} birth year`}
                  value={child.childBirthYear}
                  integer
                  min={minYear}
                  max={ctx.currentYear}
                  onChange={(childBirthYear) => patchChild(index, { childBirthYear })}
                  onInvalidChange={(invalid) => {
                    const key = keys[index];
                    if (key !== undefined) setInvalid(key, invalid);
                  }}
                />
                <label className="tutorial-check">
                  <input
                    type="checkbox"
                    checked={child.primaryCaregiver}
                    onChange={(event) => patchChild(index, { primaryCaregiver: event.currentTarget.checked })}
                  />
                  I was the primary caregiver
                </label>
                <IconButton
                  icon="trash"
                  label={`Remove child ${index + 1}`}
                  className="icon-button-danger"
                  data-row-focus="preferred"
                  onClick={(event) => {
                    const row = event.currentTarget.closest("li");
                    removeChild(index);
                    focusAfterRowRemoval(row, () => addButton.current);
                  }}
                />
              </li>
            ))}
          </ul>
        )}
        {children.length >= maxChildren && <p className="tutorial-note">You can add up to {maxChildren} children.</p>}
        {children.length > 0 && (
          <p className="tutorial-effect" role="status">
            {yearsInvalid
              ? "Fix the birth years above to see the effect on your estimate."
              : !hasCaregiver
                ? "Child-rearing doesn’t change your estimate: no child is checked as primary caregiver."
                : effect === null
                  ? "The effect can’t be calculated right now. Check your answers in the earlier steps."
                  : raise >= 0.005
                    ? `Child-rearing raises your estimate by ${fmtMoneyDetail(raise)}/month (today’s $) at CPP start age ${draft.cppStartAge}.`
                    : `Child-rearing doesn’t change your estimate at CPP start age ${draft.cppStartAge}.`}
            {!yearsInvalid && effect !== null && effect.monthsDropped > 0 && (
              <>
                {" "}
                {effect.monthsDropped} {effect.monthsDropped === 1 ? "month is" : "months are"} left out of your
                average.
              </>
            )}
          </p>
        )}
        <p className="tutorial-note">
          Birth years run from {minYear} to {ctx.currentYear}.
        </p>
      </section>
      <section aria-labelledby="tutorial-disability">
        <h4 id="tutorial-disability">Disability</h4>
        <p className="tutorial-note">
          Periods of disability are out of scope for this estimate. They are not modelled, so the real amount may
          differ.
        </p>
      </section>
    </div>
  );
}
