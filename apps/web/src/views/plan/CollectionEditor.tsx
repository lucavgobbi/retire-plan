import { useImperativeHandle, type ReactNode, type Ref } from "react";
import { useWorkspace } from "../../store/api";
import type { Plan } from "@retire-plan/engine";
import type { SectionKey } from "../../domain/types";
import { addFromDraft, dispatchItemWrite, useInlineEditors } from "./fields";

/**
 * Shared list + add + inline-edit behaviour for a plan section. The section
 * supplies its heading (which owns the add button(s)), form, summary and empty
 * message; this component owns the open/close state, the per-item row, and the
 * update/remove dispatches.
 */
export function CollectionEditor<K extends SectionKey, TDraft extends object>({
  section,
  items,
  readDraft,
  renderHeading,
  renderForm,
  renderSummary,
  empty,
  panel = false,
  addRef,
}: {
  section: K;
  items: Plan[K][number][];
  readDraft: (draft: TDraft) => { errors: string[]; item: Plan[K][number] };
  renderHeading: (add: (newDraft: TDraft) => void) => ReactNode;
  renderForm: (
    item: Plan[K][number],
    handlers: { onApply: (value: Plan[K][number]) => void; onRemove: () => void; onClose: () => void },
  ) => ReactNode;
  renderSummary: (item: Plan[K][number], onEdit: () => void) => ReactNode;
  empty: ReactNode;
  /** Wrap in `<section className="panel">`; sections nested in a shared panel leave this off. */
  panel?: boolean;
  addRef?: Ref<(draft: TDraft) => void>;
}) {
  const { dispatch } = useWorkspace();
  const editors = useInlineEditors();
  const add = (newDraft: TDraft) => {
    const id = addFromDraft(dispatch, section, newDraft, readDraft);
    if (id) editors.open(id);
  };
  useImperativeHandle(addRef, () => add);
  const Container = panel ? "section" : "div";
  return (
    <Container className={panel ? "panel" : undefined} data-inline-edit-collection={addRef ? undefined : ""}>
      {renderHeading(add)}
      {items.map((item) => (
        <div className="plan-item-entry" data-inline-edit-row key={item.id}>
          {editors.isOpen(item.id)
            ? renderForm(item, {
                onApply: (value) =>
                  dispatchItemWrite(dispatch, { type: "plan/updateItem", section, id: item.id, patch: value }),
                onRemove: () => {
                  dispatch({ type: "plan/removeItem", section, id: item.id });
                  editors.close(item.id);
                },
                onClose: () => editors.close(item.id),
              })
            : renderSummary(item, () => editors.open(item.id))}
        </div>
      ))}
      {!items.length && empty}
    </Container>
  );
}
