import { ympeFor } from "@retire-plan/engine";
import { focusAfterRowRemoval } from "../../buttonFocus";
import { IconButton } from "../../IconButton";
import { useId, useMemo, useRef, useState } from "react";
import { AddMenu } from "../../AddMenu";
import {
  buildQuickHistory,
  firstHistoryYear,
  parseContributionPaste,
  quickMaximumRatio,
  TUTORIAL_BOUNDS,
  type TutorialDraft,
} from "../tutorialLogic";
import { NumField } from "./NumField";
import type { StepProps } from "./types";

const MODES: { value: TutorialDraft["historyMode"]; label: string; hint: string }[] = [
  { value: "paste", label: "Paste from my Statement of Contributions", hint: "Most accurate" },
  { value: "quick", label: "Quick estimate", hint: "Answer two questions" },
  { value: "table", label: "Enter year by year", hint: "Type each year yourself" },
];

export function HistoryStep({ draft, update, ctx }: StepProps) {
  const { birthYear } = ctx.plan.profile;
  const { currentYear } = ctx;
  const [pasteRevision, setPasteRevision] = useState(0);
  const parsed = useMemo(
    () => parseContributionPaste(draft.pasteText, { birthYear, currentYear }),
    [draft.pasteText, birthYear, currentYear],
  );
  const minYear = firstHistoryYear(birthYear);
  const chooseMode = (historyMode: TutorialDraft["historyMode"]) => {
    if (historyMode === draft.historyMode) return;
    let { history } = draft;
    // Quick mode derives history from its answers, so seed the editable rows when leaving it.
    if (draft.historyMode === "quick" && !draft.noPastContributions) {
      history =
        historyMode === "table" ? buildQuickHistory(birthYear, draft.quick, currentYear, ctx.data) : parsed.rows;
    }
    update({ historyMode, history });
  };
  const setNoPast = (noPastContributions: boolean) =>
    update({
      noPastContributions,
      history: noPastContributions || draft.historyMode !== "paste" ? [] : parsed.rows,
    });
  return (
    <div className="tutorial-prose">
      <p>
        CPP uses your pensionable earnings for each year, from age 18 (or 1966) until you start the pension. Choose how
        to tell us about the years that have already happened.
      </p>
      <fieldset className="item-surface tutorial-choice">
        <legend>How would you like to enter your history?</legend>
        {MODES.map(({ value, label, hint }) => (
          <label key={value}>
            <input
              type="radio"
              name="history-mode"
              checked={draft.historyMode === value}
              onChange={() => chooseMode(value)}
            />
            <span>
              {label} <small>· {hint}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="tutorial-check">
        <input
          type="checkbox"
          checked={draft.noPastContributions}
          onChange={(event) => setNoPast(event.currentTarget.checked)}
        />
        I have no CPP contributions yet
      </label>
      {draft.noPastContributions && (
        <p className="tutorial-note">
          The estimate will assume no earnings before {currentYear}. Only the future work you describe next counts.
        </p>
      )}

      {!draft.noPastContributions && draft.historyMode === "paste" && (
        <>
          <div className="tutorial-field">
            <label htmlFor="tutorial-paste">Paste your earnings table</label>
            <small id="tutorial-paste-help">
              Copy the year and pensionable earnings rows from the statement. Dollar signs, commas, tabs and extra
              columns are fine. Editing this text reads it again and replaces any changes you made in the table below.
            </small>
            <textarea
              id="tutorial-paste"
              rows={6}
              aria-describedby="tutorial-paste-help"
              value={draft.pasteText}
              onChange={(event) => {
                const pasteText = event.currentTarget.value;
                setPasteRevision((revision) => revision + 1);
                update({ pasteText, history: parseContributionPaste(pasteText, { birthYear, currentYear }).rows });
              }}
            />
          </div>
          {parsed.issues.length > 0 && (
            <div className="tutorial-issues" role="status">
              <p>
                {parsed.issues.length} {parsed.issues.length === 1 ? "line was" : "lines were"} skipped:
              </p>
              <ul>
                {parsed.issues.map((issue) => (
                  <li key={`${issue.line}-${issue.text}`}>
                    Line {issue.line} (“{issue.text}”): {issue.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {!draft.noPastContributions && draft.historyMode === "quick" && (
        <QuickAnswers draft={draft} update={update} ctx={ctx} />
      )}

      {!draft.noPastContributions && draft.historyMode !== "quick" && (
        <HistoryTable
          key={pasteRevision}
          rows={draft.history}
          onChange={(history) => update({ history })}
          minYear={minYear}
          maxYear={currentYear}
          empty={draft.historyMode === "paste" ? "Pasted rows appear here, and you can edit them." : undefined}
        />
      )}
    </div>
  );
}

function QuickAnswers({ draft, update, ctx }: Pick<StepProps, "draft" | "update" | "ctx">) {
  const { quick } = draft;
  const { currentYear, data } = ctx;
  const { birthYear } = ctx.plan.profile;
  const ympe = ympeFor(currentYear, data, draft.wageGrowth);
  const maxRatio = quickMaximumRatio(ctx);
  const atMax = quick.ratioOfYmpe >= maxRatio - 1e-9;
  const years = useMemo(
    () => buildQuickHistory(birthYear, quick, currentYear, data),
    [birthYear, quick, currentYear, data],
  );
  return (
    <div className="item-surface tutorial-quick">
      <NumField
        label="I started working at age"
        value={quick.startAge}
        integer
        min={TUTORIAL_BOUNDS.quickStartAge.min}
        max={TUTORIAL_BOUNDS.quickStartAge.max}
        onChange={(startAge) => update({ quick: { ...quick, startAge } })}
      />
      {!atMax && (
        <NumField
          label="Most years I earned about this % of the maximum pensionable earnings (YMPE)"
          value={quick.ratioOfYmpe}
          scale={100}
          min={TUTORIAL_BOUNDS.earningsRatio.min}
          max={TUTORIAL_BOUNDS.earningsRatio.max}
          help={`The YMPE is the earnings ceiling for CPP ($${Math.round(ympe).toLocaleString("en-CA")} in ${currentYear}). For the maximum, use the box below.`}
          onChange={(ratioOfYmpe) => update({ quick: { ...quick, ratioOfYmpe } })}
        />
      )}
      <label className="tutorial-check">
        <input
          type="checkbox"
          checked={atMax}
          onChange={(event) =>
            update({ quick: { ...quick, ratioOfYmpe: event.currentTarget.checked ? maxRatio : 0.9 } })
          }
        />
        At or above the maximum most years
      </label>
      {atMax && (
        <p className="tutorial-note">
          That counts as {(maxRatio * 100).toFixed(1)}% of the YMPE in {currentYear}: the most that counts toward both
          CPP tiers.
        </p>
      )}
      <p className="tutorial-note">
        That covers {years.length} {years.length === 1 ? "year" : "years"} of history. You can switch to year-by-year
        entry afterwards to fine-tune it.
      </p>
    </div>
  );
}

function HistoryTable({
  rows,
  onChange,
  minYear,
  maxYear,
  empty,
}: {
  rows: TutorialDraft["history"];
  onChange: (rows: TutorialDraft["history"]) => void;
  minYear: number;
  maxYear: number;
  empty?: string;
}) {
  // Years can be edited or temporarily duplicated, so each row needs a key independent of its year and position.
  const [rowKeys, setRowKeys] = useState(() => rows.map((_, index) => index));
  const nextRowKey = useRef(rows.length);
  const addButton = useRef<HTMLButtonElement>(null);
  const headingId = useId();
  const replace = (index: number, patch: Partial<TutorialDraft["history"][number]>) =>
    onChange(rows.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  const remove = (index: number) => {
    setRowKeys((keys) => keys.filter((_, at) => at !== index));
    onChange(rows.filter((_, at) => at !== index));
  };
  // New rows take the latest year that is not listed yet.
  const used = new Set(rows.map((row) => row.year));
  let freeYear: number | null = null;
  for (let year = maxYear; year >= minYear; year -= 1) {
    if (!used.has(year)) {
      freeYear = year;
      break;
    }
  }
  const add = () => {
    if (freeYear === null) return;
    const key = nextRowKey.current++;
    setRowKeys((keys) => [...keys, key]);
    onChange([...rows, { year: freeYear, pensionableEarnings: 0 }]);
  };
  return (
    <div className="tutorial-table-wrap">
      <header className="section-heading">
        <h4 id={headingId}>Pensionable earnings by year</h4>
        <AddMenu ref={addButton} label="Add a year" disabled={freeYear === null} onAdd={add} />
      </header>
      {rows.length === 0 && empty && <p className="empty-state">{empty}</p>}
      {rows.length > 0 && (
        <table className="tutorial-table" aria-labelledby={headingId}>
          <thead>
            <tr>
              <th scope="col">Year</th>
              <th scope="col">Pensionable earnings ($)</th>
              <th scope="col">
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={rowKeys[index]}>
                <td>
                  <NumField
                    hideLabel
                    label={`Year, row ${index + 1}`}
                    value={row.year}
                    integer
                    min={minYear}
                    max={maxYear}
                    onChange={(year) => replace(index, { year })}
                  />
                </td>
                <td>
                  <NumField
                    hideLabel
                    group
                    label={`Pensionable earnings for ${row.year}`}
                    value={row.pensionableEarnings}
                    min={TUTORIAL_BOUNDS.historyEarnings.min}
                    max={TUTORIAL_BOUNDS.historyEarnings.max}
                    onChange={(pensionableEarnings) => replace(index, { pensionableEarnings })}
                  />
                </td>
                <td>
                  <IconButton
                    icon="trash"
                    label={`Remove ${row.year}`}
                    className="icon-button-danger"
                    data-row-focus="preferred"
                    onClick={(event) => {
                      const row = event.currentTarget.closest("tr");
                      remove(index);
                      focusAfterRowRemoval(row, () => addButton.current);
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rows.some((row) => row.pensionableEarnings < 0) && (
        <p className="tutorial-note">Negative earnings are allowed here. The estimate treats them as $0.</p>
      )}
    </div>
  );
}
