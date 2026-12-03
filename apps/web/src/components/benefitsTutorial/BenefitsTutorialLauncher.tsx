import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";

// The tutorial and the engine data it loads are only needed once someone opens it.
const BenefitsTutorial = lazy(() =>
  import("./BenefitsTutorial").then((module) => ({ default: module.BenefitsTutorial })),
);

interface OpenTutorialOptions {
  /** The income being edited when the tutorial was opened from its form; Review offers to update it. */
  originIncomeId?: string;
}
type OpenTutorial = (event: MouseEvent<HTMLElement>, options?: OpenTutorialOptions) => void;

const OpenBenefitsTutorial = createContext<OpenTutorial | null>(null);

/** Marks the control that is always rendered by the launcher's host, used as a focus fallback. */
export const TUTORIAL_OPENER_ATTRIBUTE = "data-benefits-tutorial-opener";

export function useOpenBenefitsTutorial(): OpenTutorial | null {
  return useContext(OpenBenefitsTutorial);
}

/** Hides the tutorial entries below it, for hosts (like the setup wizard's detailed editor) that offer a single entry. */
export function HideBenefitsTutorial({ children }: { children: ReactNode }) {
  return <OpenBenefitsTutorial.Provider value={null}>{children}</OpenBenefitsTutorial.Provider>;
}

/**
 * Owns the tutorial's open state and returns focus to the control that opened it.
 * `onApplied` runs when Apply changed the plan (not on a plain Close), before focus is restored.
 */
export function BenefitsTutorialLauncher({ children, onApplied }: { children: ReactNode; onApplied?: () => void }) {
  const [open, setOpen] = useState<OpenTutorialOptions | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  // The dialog (if any) the opener lives in, so the focus fallback never reaches behind a modal.
  const scope = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  const openTutorial = useCallback<OpenTutorial>((event, options = {}) => {
    trigger.current = event.currentTarget;
    scope.current = event.currentTarget.closest("dialog");
    setOpen(options);
  }, []);
  const isOpen = open !== null;
  useLayoutEffect(() => {
    if (!isOpen && wasOpen.current) {
      const root = scope.current?.isConnected ? scope.current : document;
      const target = trigger.current?.isConnected
        ? trigger.current
        : root.querySelector<HTMLElement>(`[${TUTORIAL_OPENER_ATTRIBUTE}]`);
      target?.focus();
    }
    wasOpen.current = isOpen;
  }, [isOpen]);
  return (
    <OpenBenefitsTutorial.Provider value={openTutorial}>
      {children}
      {open && (
        <Suspense fallback={null}>
          <BenefitsTutorial originIncomeId={open.originIncomeId} onApplied={onApplied} onClose={() => setOpen(null)} />
        </Suspense>
      )}
    </OpenBenefitsTutorial.Provider>
  );
}
