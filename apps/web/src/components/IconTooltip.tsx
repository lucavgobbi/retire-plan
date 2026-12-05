import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type DOMAttributes,
  type FocusEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";

const TOOLTIP_EDGE = 8;

export function useIconTooltip<T extends HTMLElement>(
  disabled = false,
  events: Pick<DOMAttributes<T>, "onPointerEnter" | "onPointerLeave" | "onFocus" | "onBlur"> = {},
) {
  const [anchor, setAnchor] = useState<T | null>(null);
  const pointerOnAnchor = useRef(false);
  const pointerOnTooltip = useRef(false);
  const keyboardFocus = useRef(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useLayoutEffect(() => () => clearTimeout(closeTimer.current), []);

  const show = (element: T) => {
    clearTimeout(closeTimer.current);
    if (!disabled && !element.matches(":disabled")) setAnchor(element);
  };
  const hideOnLeave = useCallback(() => {
    clearTimeout(closeTimer.current);
    if (keyboardFocus.current || pointerOnAnchor.current || pointerOnTooltip.current) return;
    // Give the pointer time to reach the overlay when it is clamped or flipped.
    closeTimer.current = setTimeout(() => setAnchor(null), 120);
  }, []);
  const dismiss = useCallback(() => {
    clearTimeout(closeTimer.current);
    pointerOnTooltip.current = false;
    setAnchor(null);
  }, []);

  useLayoutEffect(() => {
    if (disabled) dismiss();
  }, [disabled, dismiss]);

  const onHoverChange = useCallback(
    (hovered: boolean) => {
      pointerOnTooltip.current = hovered;
      if (hovered) clearTimeout(closeTimer.current);
      else hideOnLeave();
    },
    [hideOnLeave],
  );

  return {
    anchor: disabled ? null : anchor,
    dismiss,
    onHoverChange,
    anchorEvents: {
      onPointerEnter: (event: ReactPointerEvent<T>) => {
        events.onPointerEnter?.(event);
        if (event.pointerType === "touch") return;
        pointerOnAnchor.current = true;
        show(event.currentTarget);
      },
      onPointerLeave: (event: ReactPointerEvent<T>) => {
        events.onPointerLeave?.(event);
        pointerOnAnchor.current = false;
        hideOnLeave();
      },
      onFocus: (event: FocusEvent<T>) => {
        events.onFocus?.(event);
        keyboardFocus.current = event.currentTarget.matches(":focus-visible");
        if (keyboardFocus.current) show(event.currentTarget);
      },
      onBlur: (event: FocusEvent<T>) => {
        events.onBlur?.(event);
        keyboardFocus.current = false;
        if (!pointerOnAnchor.current && !pointerOnTooltip.current) dismiss();
      },
    },
  };
}

export function IconTooltip({
  anchor,
  label,
  dismiss,
  onHoverChange,
}: {
  anchor: HTMLElement;
  label: string;
  dismiss: () => void;
  onHoverChange: (hovered: boolean) => void;
}) {
  const tooltip = useRef<HTMLSpanElement>(null);
  const dialog = anchor.closest("dialog[open], [role=dialog]");

  useLayoutEffect(() => {
    const overlay = tooltip.current;
    if (!overlay) return;

    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const bounds = dialog?.getBoundingClientRect();
      const viewport = document.documentElement;
      const width = viewport.clientWidth || window.innerWidth;
      const height = viewport.clientHeight || window.innerHeight;
      const left = Math.max(0, bounds?.left ?? 0) + TOOLTIP_EDGE;
      const right = Math.min(width, bounds?.right ?? width) - TOOLTIP_EDGE;
      const top = Math.max(0, bounds?.top ?? 0) + TOOLTIP_EDGE;
      const bottom = Math.min(height, bounds?.bottom ?? height) - TOOLTIP_EDGE;
      if (
        anchor.matches(":disabled") ||
        rect.bottom < top - TOOLTIP_EDGE ||
        rect.top > bottom + TOOLTIP_EDGE ||
        rect.right < left - TOOLTIP_EDGE ||
        rect.left > right + TOOLTIP_EDGE
      ) {
        dismiss();
        return;
      }
      overlay.style.setProperty("--tooltip-width", `${Math.max(0, right - left)}px`);
      overlay.style.setProperty("--tooltip-height", `${Math.max(0, bottom - top)}px`);
      const { width: overlayWidth, height: overlayHeight } = overlay.getBoundingClientRect();
      const above = rect.top - top >= overlayHeight || rect.top - top > bottom - rect.bottom;
      const x = rect.left + (rect.width - overlayWidth) / 2;
      const y = above ? rect.top - overlayHeight : rect.bottom;
      overlay.dataset.placement = above ? "above" : "below";
      overlay.style.left = `${Math.max(left, Math.min(x, right - overlayWidth))}px`;
      overlay.style.top = `${Math.max(top, Math.min(y, bottom - overlayHeight))}px`;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    };

    let hovering = false;
    const updateHover = (overTooltip: boolean) => {
      if (hovering === overTooltip) return;
      hovering = overTooltip;
      onHoverChange(hovering);
    };
    // Track the overlay's hover area without making it a target for clicks.
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const { left, right, top, bottom } = overlay.getBoundingClientRect();
      updateHover(event.clientX >= left && event.clientX < right && event.clientY >= top && event.clientY < bottom);
    };
    const onPointerOut = (event: PointerEvent) => {
      if (event.relatedTarget === null && event.pointerType !== "touch") updateHover(false);
    };
    const onOutsideActivation = (event: Event) => {
      if (event.target instanceof Node && anchor.contains(event.target)) return;
      dismiss();
    };

    position();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(position);
    observer?.observe(anchor);
    if (dialog) observer?.observe(dialog);
    const intersection =
      typeof IntersectionObserver === "undefined"
        ? undefined
        : new IntersectionObserver(([entry]) => {
            if (entry && !entry.isIntersecting) dismiss();
          });
    intersection?.observe(anchor);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerout", onPointerOut, true);
    document.addEventListener("pointerdown", onOutsideActivation, true);
    document.addEventListener("click", onOutsideActivation, true);
    return () => {
      observer?.disconnect();
      intersection?.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerout", onPointerOut, true);
      document.removeEventListener("pointerdown", onOutsideActivation, true);
      document.removeEventListener("click", onOutsideActivation, true);
    };
  }, [anchor, dialog, dismiss, label, onHoverChange]);

  // A native modal is above the document's stacking contexts.
  return createPortal(
    <span ref={tooltip} className="icon-tooltip" aria-hidden="true" style={{ pointerEvents: "none" }}>
      <span>{label}</span>
    </span>,
    dialog?.matches("dialog") ? dialog : document.body,
  );
}
