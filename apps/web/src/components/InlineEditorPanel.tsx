import { useLayoutEffect, useRef, type ReactNode } from "react";
import { focusAfterAction, focusAfterRowRemoval } from "./buttonFocus";
import { IconButton } from "./IconButton";
import "./inlineEditorPanel.css";

/** Shared, in-place editor frame used by plan rows and scenario cards. */
export function InlineEditorPanel({
  title,
  children,
  onClose,
  onRemove,
  className = "",
}: {
  title: string;
  children: ReactNode;
  onClose?: () => void;
  onRemove?: () => void;
  className?: string;
}) {
  const panelRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    panelRef.current?.querySelector<HTMLElement>("input:not([type=hidden]), select, textarea")?.focus();
  }, []);

  const close = () => {
    const row = panelRef.current?.closest<HTMLElement>("[data-inline-edit-row]");
    onClose?.();
    focusAfterAction(() => row?.querySelector<HTMLElement>("[data-inline-edit-trigger]"));
  };

  return (
    <section ref={panelRef} className={`inline-editor-panel item-surface ${className}`.trim()} aria-label={title}>
      <div className="item-heading">
        <div className="item-title">
          <h3>{title}</h3>
        </div>
        <div className="item-actions">
          {onRemove && (
            <IconButton
              icon="trash"
              data-row-focus="destructive"
              label={`Remove ${title}`}
              className="icon-button-danger"
              onClick={() => {
                const row = panelRef.current?.closest("[data-inline-edit-row]") ?? null;
                const collection = row?.closest("[data-inline-edit-collection]");
                onRemove();
                focusAfterRowRemoval(row, () =>
                  collection?.querySelector<HTMLElement>("button[data-add-trigger]:enabled"),
                );
              }}
            />
          )}
          <IconButton
            icon="close"
            label="Close editor"
            data-row-focus="preferred"
            onClick={close}
            disabled={!onClose}
          />
        </div>
      </div>
      {children}
    </section>
  );
}
