// Lane B (Task 3). Sample plan — derived from the engine golden fixture.
// Origin: packages/engine/tests/golden/samplePlan.ts (post-Task-15 remediation),
// copied 2026-11-10. It has since diverged on purpose: the OAS amount here is the
// current annual maximum ($9,150), while the golden fixture keeps its own pinned
// 8,907.72. Keep the two independent; the engine golden pin must not follow this file.
// NOTE: makeSampleScenario / sampleTables stay in the golden test module — they
// are engine-test plumbing, not part of the UI sample contract.
import type { Plan } from "@retire-plan/engine";
import type { PlanMeta, Workspace } from "../domain/types";

/**
 * Built-in sample for a 45-year-old Ontarian, based on the engine's golden fixture.
 * home $700k @2%; mortgage $350k @4.5%/25yr/$1930 monthly; RRSP $180k;
 * TFSA $60k; non-reg $40k; salary $95k @2% raises; expenses $55k @2%;
 * policy TFSA cap $7k -> RRSP; CPP $8k @65; OAS @65 ($9,150, the current annual maximum);
 * Salary follows the default retirement age of 65. Project to 95. All mixes 70/25/05.
 */
export function makeSamplePlan(): Plan {
  const mix = { equity: 0.7, bond: 0.25, cash: 0.05 };
  return {
    profile: { birthYear: 1981, currentAge: 45, province: "ON", endAge: 95 },
    accounts: [
      { id: "rrsp", type: "rrsp", balance: 180_000, assetMix: mix },
      { id: "tfsa", type: "tfsa", balance: 60_000, assetMix: mix },
      { id: "nonreg", type: "nonreg", balance: 40_000, assetMix: mix },
    ],
    assets: [{ id: "home", kind: "primary-home", name: "Home", value: 700_000, appreciationRate: 0.02 }],
    debts: [
      {
        id: "mortgage",
        kind: "mortgage",
        rate: 0.045,
        termYears: 25,
        amortizationYears: 25,
        balance: 350_000,
        monthlyPayment: 1_930,
      },
    ],
    incomes: [
      { id: "salary", kind: "employment", annualAmount: 95_000, startAge: 45, endAtRetirement: true, raiseRate: 0.02 },
      { id: "cpp", kind: "cpp", annualAmount: 8_000, startAge: 65, raiseRate: 0 },
      { id: "oas", kind: "oas", annualAmount: 9_150, startAge: 65, raiseRate: 0 },
    ],
    expenses: [{ id: "living", name: "Living", annualAmount: 55_000, startAge: 45, inflationRate: 0.02 }],
    savingsPolicy: [
      { id: "tfsa", priority: 1, target: "tfsa", perYearCap: 7_000 },
      { id: "rrsp", priority: 2, target: "rrsp" },
    ],
  };
}

/**
 * Workspace for the recovery and sample-plan flows. The deterministic scenario
 * inherits the base projection settings.
 */
export function makeSampleWorkspace(meta: Partial<PlanMeta> = {}): Workspace {
  const id = meta.id ?? tempId();
  return {
    meta: {
      id,
      name: meta.name ?? "Sample plan",
      updatedAt: meta.updatedAt ?? new Date().toISOString(),
    },
    plan: makeSamplePlan(),
    scenarios: [
      {
        id: "sample",
        name: "Golden sample",
        basePlanId: id,
        simMode: "deterministic",
        overrides: {},
      },
    ],
  };
}

function tempId(): string {
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi?.randomUUID === "function") return cryptoApi.randomUUID();
  return `sample-${Date.now().toString(36)}`;
}
