import { useLayoutEffect, useRef, useState } from "react";
import { suspendAutosave, type StorageProvider } from "../storage";
import { useWorkspace, type Workspace } from "../store/api";
import { createEmptyWorkspace } from "../domain/defaults";
import { deepEqual } from "../domain/deepEqual";
import type { ScenarioBase } from "../domain/types";

/** Setup-wizard state: when it is open, whether the untouched sample is still pending, and how it saves. */
export function useSetupWizard({ provider, firstLaunch }: { provider?: StorageProvider; firstLaunch: boolean }) {
  const { workspace, baseScenario: effectiveBaseScenario, dispatch } = useWorkspace();
  const [wizard, setWizard] = useState<"fresh" | "rerun" | null>(firstLaunch ? "fresh" : null);
  const [firstSample] = useState(firstLaunch ? workspace : null);
  const [sampleAccepted, setSampleAccepted] = useState(false);
  const wizardTrigger = useRef<HTMLButtonElement>(null);
  const wasWizardOpen = useRef(false);
  const sampleUntouched =
    firstSample !== null &&
    workspace.plan === firstSample.plan &&
    workspace.baseScenario === firstSample.baseScenario &&
    workspace.scenarios === firstSample.scenarios;
  const cleanSetup = sampleUntouched && !sampleAccepted;
  const deferSave = wizard === "fresh" || cleanSetup;
  const dismissWizard = () => setWizard(null);
  useLayoutEffect(() => {
    if (!wizard && wasWizardOpen.current) wizardTrigger.current?.focus();
    wasWizardOpen.current = wizard !== null;
  }, [wizard]);
  async function finishWizard(plan: Workspace["plan"], baseScenario: ScenarioBase) {
    const startingFresh = wizard === "fresh";
    if (!startingFresh && deepEqual(plan, workspace.plan) && deepEqual(baseScenario, effectiveBaseScenario)) {
      dismissWizard();
      return;
    }
    const next = startingFresh
      ? {
          ...createEmptyWorkspace(),
          meta: { id: crypto.randomUUID(), name: "My plan", updatedAt: new Date().toISOString() },
          plan,
          baseScenario,
        }
      : { ...workspace, plan, baseScenario };
    const resume = provider ? suspendAutosave(provider) : undefined;
    try {
      await provider?.save(next);
      dispatch(
        startingFresh ? { type: "workspace/loaded", workspace: next } : { type: "plan/applySetup", plan, baseScenario },
      );
      resume?.(next);
      dismissWizard();
    } catch (error) {
      resume?.();
      throw error;
    }
  }
  return {
    wizard,
    setWizard,
    wizardTrigger,
    sampleUntouched,
    sampleAccepted,
    setSampleAccepted,
    cleanSetup,
    deferSave,
    dismissWizard,
    finishWizard,
  };
}
