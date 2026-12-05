import { useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import type { KeyboardEvent, Ref } from "react";
import { IconButton } from "./IconButton";
import "./addMenu.css";

interface AddMenuOption<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
}

export function addMenuOptions<T extends string>(labels: Record<T, string>): AddMenuOption<T>[] {
  return (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }));
}

type AddMenuProps<T extends string> = {
  label: string;
  disabled?: boolean;
  ref?: Ref<HTMLButtonElement>;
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
  ref,
}: AddMenuProps<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();
  useImperativeHandle(ref, () => buttonRef.current!, []);
  const hasMenu = onSelect !== undefined && options.length > 1;
  const canAdd = !disabled && (onSelect === undefined || options.some((option) => !option.disabled));
  const menuOpen = canAdd && hasMenu && open;

  useEffect(() => {
    if (menuOpen) itemRefs.current.find((item) => item && !item.disabled)?.focus();
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [menuOpen]);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = itemRefs.current.filter((item) => item && !item.disabled);
    const current = items.findIndex((item) => item === document.activeElement);
    const focusItem = (index: number) => items[(index + items.length) % items.length]?.focus();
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

  return (
    <span className="add-menu" ref={rootRef}>
      <IconButton
        ref={buttonRef}
        icon="plus"
        label={label}
        disabled={!canAdd}
        tooltipSuppressed={menuOpen}
        data-add-trigger
        aria-haspopup={hasMenu ? "menu" : undefined}
        aria-expanded={hasMenu ? menuOpen : undefined}
        aria-controls={menuOpen ? menuId : undefined}
        onClick={() => {
          if (onSelect === undefined) onAdd();
          else if (hasMenu) setOpen((value) => !value);
          else if (options[0] && !options[0].disabled) onSelect(options[0].value);
        }}
        onKeyDown={(event) => {
          if (hasMenu && !open && event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
          }
        }}
      />
      {menuOpen && (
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
              disabled={option.disabled}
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
