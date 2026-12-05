import { useLayoutEffect, useRef, type ReactNode } from "react";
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
    window.requestAnimationFrame(() => row?.querySelector<HTMLElement>("[data-inline-edit-trigger]")?.focus());
  };

  return (
    <section ref={panelRef} className={`inline-editor-panel ${className}`.trim()} aria-label={title}>
      <div className="inline-editor-heading">
        <h3>{title}</h3>
        <div className="inline-editor-actions">
          {onRemove && <IconButton icon="trash" label="Remove" className="icon-button-danger" onClick={onRemove} />}
          <IconButton icon="close" label="Close editor" onClick={close} disabled={!onClose} />
        </div>
      </div>
      {children}
    </section>
  );
}
