import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { IconButton } from "./IconButton";
import "./addMenu.css";

interface AddMenuOption<T extends string> {
  value: T;
  label: string;
}

export function addMenuOptions<T extends string>(labels: Record<T, string>): AddMenuOption<T>[] {
  return (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }));
}

type AddMenuProps<T extends string> = {
  label: string;
  disabled?: boolean;
} & (
  | { onAdd: () => void; options?: readonly []; onSelect?: never }
  | { onSelect: (value: T) => void; options: readonly AddMenuOption<T>[]; onAdd?: never }
);

export function AddMenu<T extends string = string>({
  label,
  options,
  onAdd,
  onSelect,
  disabled = false,
}: AddMenuProps<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();

  useEffect(() => {
    if (open) itemRefs.current[0]?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  const focusItem = (index: number) => {
    const count = options?.length ?? 0;
    itemRefs.current[(index + count) % count]?.focus();
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = itemRefs.current;
    const current = items.findIndex((item) => item === document.activeElement);
    switch (event.key) {
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        close();
        break;
      case "Tab":
        close();
        break;
      case "ArrowDown":
        event.preventDefault();
        focusItem(current + 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        focusItem(current - 1);
        break;
      case "Home":
        event.preventDefault();
        focusItem(0);
        break;
      case "End":
        event.preventDefault();
        focusItem(-1);
        break;
    }
  };

  const hasMenu = onSelect !== undefined && options.length > 1;
  return (
    <span className="add-menu" ref={rootRef}>
      <IconButton
        ref={buttonRef}
        icon="plus"
        label={label}
        disabled={disabled}
        aria-haspopup={hasMenu ? "menu" : undefined}
        aria-expanded={hasMenu ? open : undefined}
        aria-controls={hasMenu && open ? menuId : undefined}
        onClick={() => {
          if (onSelect === undefined) onAdd();
          else if (hasMenu) setOpen((value) => !value);
          else if (options[0]) onSelect(options[0].value);
        }}
        onKeyDown={(event) => {
          if (hasMenu && !open && event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
          }
        }}
      />
      {hasMenu && open && (
        <div id={menuId} className="add-menu-list" role="menu" aria-label={label} onKeyDown={onMenuKeyDown}>
          {options.map((option, index) => (
            <button
              key={option.value}
              ref={(node) => {
                itemRefs.current[index] = node;
              }}
              type="button"
              role="menuitem"
              className="add-menu-item"
              onClick={() => {
                close();
                onSelect(option.value);
              }}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}
