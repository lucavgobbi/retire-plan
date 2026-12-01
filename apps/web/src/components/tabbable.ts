const TABBABLE = "button, input, select, textarea, a[href], summary, [tabindex='0']";

/** Visible, enabled controls inside `container` that a Tab press can land on, in DOM order. */
export function tabbableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(TABBABLE)).filter((element) => {
    if (element.matches(":disabled, input[type='hidden'], [tabindex='-1']") || element.closest("[hidden]"))
      return false;
    for (
      let details = element.closest("details");
      details;
      details = details.parentElement?.closest("details") ?? null
    ) {
      if (!details.open && element !== details.querySelector("summary")) return false;
    }
    return true;
  });
}

/** Keeps Tab / Shift+Tab inside `container`. Returns true when it redirected focus. */
export function trapTab(
  event: { key: string; shiftKey: boolean; preventDefault(): void },
  container: HTMLElement,
  fallback?: HTMLElement | null,
): boolean {
  if (event.key !== "Tab") return false;
  const controls = tabbableElements(container);
  const next = event.shiftKey ? controls.at(-1) : controls[0];
  const edge = event.shiftKey ? controls[0] : controls.at(-1);
  if (document.activeElement !== edge && controls.some((control) => control === document.activeElement)) return false;
  event.preventDefault();
  (next ?? fallback ?? container).focus();
  return true;
}
