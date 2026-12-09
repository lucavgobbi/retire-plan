import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { IconButton } from "../../components/IconButton";
import type { Plan } from "@retire-plan/engine";
import type { Action } from "../../domain/actions";
import type { SectionKey } from "../../domain/types";
import { useWorkspace } from "../../store/api";
import { NumberTextInput } from "../../components/NumberTextInput";
import { InlineEditorPanel } from "../../components/InlineEditorPanel";

export const SetupStepContext = createContext(false);

export function makeId(prefix: string): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? `${prefix}-${crypto.randomUUID()}`
    : `${prefix}-${Date.now()}`;
}

export function PlanField({
  label,
  optional,
  help,
  children,
}: {
  label: string;
  optional?: boolean;
  help?: string;
  children: (accessibility: { "aria-labelledby"?: string; "aria-describedby"?: string }) => ReactNode;
}) {
  const id = useId();
  const description = useContext(SetupStepContext) ? help : undefined;
  return (
    <label className="plan-field">
      <span className="field-label" id={id}>
        {label}
        {optional && <span className="plan-optional"> · optional</span>}
      </span>
      {children(description ? { "aria-labelledby": id, "aria-describedby": `${id}-help` } : {})}
      {description && <small id={`${id}-help`}>{description}</small>}
    </label>
  );
}

export function TextInput({
  label,
  value,
  onChange,
  step,
  min,
  optional = false,
  group = true,
  keepInvalidDraft = false,
  help,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  step?: string;
  min?: string;
  optional?: boolean;
  group?: boolean;
  keepInvalidDraft?: boolean;
  help?: string;
}) {
  const inSetup = useContext(SetupStepContext);
  return (
    <PlanField label={label} optional={optional} help={help}>
      {(accessibility) => (
        <NumberTextInput
          {...accessibility}
          step={step ?? "any"}
          min={min}
          group={group}
          keepInvalidDraft={keepInvalidDraft || inSetup}
          value={value}
          onChange={onChange}
        />
      )}
    </PlanField>
  );
}

export function TextField({
  label,
  value,
  onChange,
  placeholder,
  optional = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  optional?: boolean;
}) {
  return (
    <PlanField label={label} optional={optional} help={optional ? "Leave blank to use the default label." : undefined}>
      {(accessibility) => (
        <input
          {...accessibility}
          type="text"
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      )}
    </PlanField>
  );
}

export function SelectField<T extends string>({
  label,
  value,
  choices,
  onChange,
  labels,
  help,
}: {
  label: string;
  value: T;
  choices: readonly T[];
  onChange: (value: T) => void;
  labels?: Record<T, string>;
  help?: string;
}) {
  return (
    <PlanField label={label} help={help}>
      {(accessibility) => (
        <select {...accessibility} value={value} onChange={(event) => onChange(event.currentTarget.value as T)}>
          {choices.map((choice) => (
            <option key={choice} value={choice}>
              {labels?.[choice] ?? choice}
            </option>
          ))}
        </select>
      )}
    </PlanField>
  );
}

export function requiredNumber(raw: string, label: string, errors: string[], minimum?: number): number {
  if (raw.trim() === "") {
    errors.push(`${label} is required.`);
    return 0;
  }
  // Plain decimals or explicit scientific notation only: Number() alone also accepts "0x10" and "Infinity".
  const value = /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(raw.trim()) ? Number(raw) : NaN;
  if (!Number.isFinite(value)) {
    errors.push(`${label} must be a finite number.`);
    return 0;
  }
  if (minimum !== undefined && value < minimum) errors.push(`${label} must be at least ${minimum}.`);
  return value;
}

export function optionalNumber(raw: string, label: string, errors: string[], minimum?: number): number | undefined {
  if (raw.trim() === "") return undefined;
  return requiredNumber(raw, label, errors, minimum);
}

export function requiredInteger(raw: string, label: string, errors: string[], minimum?: number): number {
  const value = requiredNumber(raw, label, errors, minimum);
  if (Number.isFinite(value) && !Number.isInteger(value)) errors.push(`${label} must be a whole number.`);
  return value;
}

export function optionalInteger(raw: string, label: string, errors: string[], minimum?: number): number | undefined {
  if (raw.trim() === "") return undefined;
  return requiredInteger(raw, label, errors, minimum);
}

export function ErrorList({ errors, blocksSetup = true }: { errors: string[]; blocksSetup?: boolean }) {
  if (!errors.length) return null;
  return (
    <div className="plan-errors" data-invalid-draft={blocksSetup || undefined} role="alert" tabIndex={-1}>
      {errors.map((error) => (
        <p key={error}>{error}</p>
      ))}
    </div>
  );
}

/** Inline editor shell: heading, Remove, fields, and validation errors — no save buttons. */
export function ItemForm({
  title,
  children,
  errors,
  hasInvalidEdits,
  onRemove,
  onClose,
}: {
  title: string;
  children: ReactNode;
  errors: string[];
  hasInvalidEdits: boolean;
  onRemove?: () => void;
  onClose: () => void;
}) {
  const inSetup = useContext(SetupStepContext);
  return (
    <InlineEditorPanel title={title} onClose={inSetup && hasInvalidEdits ? undefined : onClose} onRemove={onRemove}>
      <div className="plan-fields">
        {children}
        {(!inSetup || hasInvalidEdits) && <ApplyNotice errors={errors} />}
      </div>
      <ErrorList errors={errors} blocksSetup={hasInvalidEdits} />
    </InlineEditorPanel>
  );
}

export function ReadOnlyItemCard({
  title,
  badge,
  primaryLabel,
  primaryValue,
  details,
  onEdit,
}: {
  title: string;
  badge: string;
  primaryLabel: string;
  primaryValue: string;
  details: [string, string][];
  onEdit: () => void;
}) {
  return (
    <section className="item-surface plan-summary-card" aria-label={`${title} summary`}>
      <div className="item-heading">
        <div className="item-title">
          <span className="item-badge">{badge}</span>
          <h3>{title}</h3>
        </div>
        <IconButton
          icon="pencil"
          label={`Edit ${title}`}
          data-inline-edit-trigger
          data-row-focus="preferred"
          onClick={onEdit}
        />
      </div>
      <div className="item-primary-value">
        <span>{primaryLabel}</span>
        <strong>{primaryValue}</strong>
      </div>
      {details.length > 0 && (
        <dl className="plan-summary-details">
          {details.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

export function useInlineEditors() {
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set());
  return {
    isOpen: (id: string) => openIds.has(id),
    open: (id: string) => setOpenIds((current) => new Set(current).add(id)),
    toggle: (id: string) =>
      setOpenIds((current) => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    close: (id: string) =>
      setOpenIds((current) => {
        if (!current.has(id)) return current;
        const next = new Set(current);
        next.delete(id);
        return next;
      }),
  };
}

/**
 * Autosave-on-edit pattern (same as the account rows): keep the draft as text,
 * parse on every change, dispatch only when the parsed item is valid and differs
 * from the last applied value. Invalid keystrokes stay in the input without
 * touching the store; external store changes refresh the draft without dispatching.
 */
export function useAutoApplyForm<TDraft extends object, TItem extends object>(
  stored: TItem,
  toDraft: (item: TItem) => TDraft,
  readDraft: (draft: TDraft) => { errors: string[]; item: TItem },
  onApply: (item: TItem) => void,
): { draft: TDraft; change: (patch: Partial<TDraft>) => void; errors: string[]; hasInvalidEdits: boolean } {
  const [draft, setDraft] = useState(() => toDraft(stored));
  const lastApplied = useRef<TDraft>(toDraft(stored));
  const refresh = useRef(toDraft);
  refresh.current = toDraft;
  // Re-sync during render, not in an effect: an external write (e.g. the benefit tutorial's Apply) must replace the
  // draft in the same commit, so an edit queued right after it can never merge into, and re-write, stale fields.
  const [seen, setSeen] = useState(stored);
  if (seen !== stored) {
    setSeen(stored);
    const current = toDraft(stored);
    if (JSON.stringify(current) !== JSON.stringify(lastApplied.current)) setDraft(current);
  }
  useLayoutEffect(() => {
    lastApplied.current = refresh.current(stored);
  }, [stored]);
  const change = (patch: Partial<TDraft>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    const parsed = readDraft(next);
    if (parsed.errors.length > 0) return;
    // Compare normalized drafts so typing "100." keeps its caret and text while
    // the stored value remains 100.
    const normalized = refresh.current(parsed.item);
    if (JSON.stringify(normalized) !== JSON.stringify(lastApplied.current)) {
      lastApplied.current = normalized;
      onApply(parsed.item);
    }
  };
  const { errors } = readDraft(draft);
  const hasInvalidEdits = errors.length > 0 && JSON.stringify(draft) !== JSON.stringify(lastApplied.current);
  return { draft, change, errors, hasInvalidEdits };
}

/** Only invalid drafts surface a notice: the actionable "not applied" warning. */
export function ApplyNotice({ errors }: { errors: string[] }) {
  const inSetup = useContext(SetupStepContext);
  return errors.length > 0 ? (
    <p className="draft-notice" role="status">
      {inSetup
        ? "Fix the indicated fields to keep these edits."
        : "These edits are not applied. Fix the errors to update the plan; the last valid values are kept."}
    </p>
  ) : null;
}

type ItemWrite<K extends SectionKey> =
  | { type: "plan/addItem"; section: K; item: Plan[K][number] }
  | { type: "plan/updateItem"; section: K; id: string; patch: Partial<Plan[K][number]> };

/** The only cast: TS cannot correlate a generic section key with the per-section Action union. */
export function dispatchItemWrite<K extends SectionKey>(
  dispatch: ReturnType<typeof useWorkspace>["dispatch"],
  action: ItemWrite<K>,
): void {
  dispatch(action as Action);
}

/** Adds an item whose default draft parses cleanly; invalid sections never dispatch. */
export function addFromDraft<K extends SectionKey, TDraft extends object>(
  dispatch: ReturnType<typeof useWorkspace>["dispatch"],
  section: K,
  newDraft: TDraft,
  readDraft: (draft: TDraft) => { errors: string[]; item: Plan[K][number] },
): string | null {
  const parsed = readDraft(newDraft);
  if (parsed.errors.length > 0) return null;
  dispatchItemWrite(dispatch, { type: "plan/addItem", section, item: parsed.item });
  return parsed.item.id;
}
