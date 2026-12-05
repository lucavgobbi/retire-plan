export function focusAfterAction(...targets: (() => HTMLElement | null | undefined)[]) {
  window.requestAnimationFrame(() => {
    for (const getTarget of targets) {
      const target = getTarget();
      if (target?.isConnected && !target.matches(":disabled") && !target.closest("[hidden], [inert]")) {
        target.focus();
        if (document.activeElement === target) return;
      }
    }
  });
}

function rowFocusTarget(row: Element | null | undefined) {
  return (
    row?.querySelector<HTMLButtonElement>('button[data-row-focus="preferred"]:enabled') ??
    row?.querySelector<HTMLButtonElement>('button[data-row-focus="alternate"]:enabled')
  );
}

export function focusAfterRowRemoval(row: Element | null, fallback: () => HTMLElement | null | undefined) {
  const next = row?.nextElementSibling;
  const previous = row?.previousElementSibling;
  focusAfterAction(
    () => rowFocusTarget(next),
    () => rowFocusTarget(previous),
    fallback,
  );
}
