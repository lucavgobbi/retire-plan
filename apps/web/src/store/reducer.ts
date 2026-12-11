import { normalizeComparisonPreference } from "../domain/comparisonSelection";
import type { Action, BenefitTarget, StreamValues } from "../domain/actions";
import type { IncomePlan, Plan, RunRecord, SectionKey, Workspace } from "../domain/types";
import { DEFAULT_SCENARIO_BASE } from "../domain/defaults";
import { calculateCurrentAge } from "../domain/age";
import { findBenefitIncome, resolveBenefitLink, type BenefitKind } from "./benefitLink";

export interface StoreState {
  workspace: Workspace;
  runs: RunRecord[];
}
export function assertNever(value: never): never {
  throw new Error(`Unknown action: ${JSON.stringify(value)}`);
}
export function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function updateSection<K extends SectionKey>(workspace: Workspace, section: K, action: Action): Workspace {
  const items = workspace.plan[section];
  let next: typeof items;
  switch (action.type) {
    case "plan/addItem":
      next = [...items, structuredClone(action.item)] as typeof items;
      break;
    case "plan/updateItem":
      next = items.map((item) =>
        item.id === action.id ? { ...item, ...structuredClone(action.patch), id: item.id } : item,
      ) as typeof items;
      break;
    case "plan/removeItem":
      next = items.filter((item) => item.id !== action.id) as typeof items;
      break;
    default:
      return workspace;
  }
  return { ...workspace, plan: { ...workspace.plan, [section]: next } };
}

/** Sets an optional workspace preference; `null` strips the key so autosave/export stop carrying the default. */
function withOptional<K extends keyof Workspace>(
  state: StoreState,
  key: K,
  value: NonNullable<Workspace[K]> | null,
): StoreState {
  if (value === null) {
    const { [key]: _removed, ...rest } = state.workspace;
    return { ...state, workspace: rest as Workspace };
  }
  return { ...state, workspace: { ...state.workspace, [key]: value } };
}

function clearBenefitLinks(
  workspace: Workspace,
  shouldClear: (kind: BenefitKind, incomeId: string) => boolean,
): Workspace {
  const estimates = workspace.plan.benefitEstimates;
  if (!estimates) return workspace;
  const next = { ...estimates };
  let changed = false;
  if (estimates.cpp?.incomeId !== undefined && shouldClear("cpp", estimates.cpp.incomeId)) {
    const { incomeId: _removed, ...rest } = estimates.cpp;
    next.cpp = rest;
    changed = true;
  }
  if (estimates.oas?.incomeId !== undefined && shouldClear("oas", estimates.oas.incomeId)) {
    const { incomeId: _removed, ...rest } = estimates.oas;
    next.oas = rest;
    changed = true;
  }
  return changed ? { ...workspace, plan: { ...workspace.plan, benefitEstimates: next } } : workspace;
}

type BenefitEstimates = NonNullable<Plan["benefitEstimates"]>;
type ApplyBenefitEstimates = Extract<Action, { type: "plan/applyBenefitEstimates" }>;
type StoreAction =
  | Exclude<Action, ApplyBenefitEstimates>
  | (ApplyBenefitEstimates & { newIncomeIds: Partial<Record<BenefitKind, string>> });

function saveBenefitEstimate<T extends { incomeId?: string }>(estimate: T, previous?: T): T {
  const copy = structuredClone(estimate);
  if (copy.incomeId === undefined && previous?.incomeId !== undefined) copy.incomeId = previous.incomeId;
  return copy;
}

export function resolveBenefitTarget(plan: Plan, kind: BenefitKind, target: BenefitTarget): IncomePlan | undefined {
  if (target.mode === "linked") return resolveBenefitLink(plan, kind);
  return target.mode === "existing" ? findBenefitIncome(plan, kind, target.incomeId) : undefined;
}

type BenefitApplyEffect =
  | { action: "update"; income: IncomePlan; endAgeCleared: boolean }
  | { action: "zero"; income: IncomePlan; endAgeCleared: false }
  | { action: "create" | "none"; income?: undefined; endAgeCleared: false };

export function benefitApplyEffect(
  plan: Plan,
  kind: BenefitKind,
  target: BenefitTarget,
  startAge?: number,
): BenefitApplyEffect {
  const income = resolveBenefitTarget(plan, kind, target);
  if (!income) return { action: startAge === undefined ? "none" : "create", income, endAgeCleared: false };
  if (startAge === undefined) return { action: "zero", income, endAgeCleared: false };
  return {
    action: "update",
    income,
    endAgeCleared: income.endAge !== undefined && income.endAge < startAge,
  };
}

function applyBenefitEstimate<K extends BenefitKind>(
  plan: Plan,
  kind: K,
  {
    estimate,
    stream,
    target,
  }: {
    estimate: NonNullable<BenefitEstimates[K]>;
    stream?: StreamValues;
    target: BenefitTarget;
  },
  newIncomeId: string | undefined,
): Plan {
  const { income, endAgeCleared } = benefitApplyEffect(plan, kind, target, stream?.startAge);
  const { incomeId: _oldLink, ...saved } = structuredClone(estimate);
  let incomeId = income?.id;
  let incomes = plan.incomes;
  if (income) {
    const updated = { ...income, annualAmount: 0 };
    if (stream) {
      updated.startAge = stream.startAge;
      updated.annualAmount = stream.annualAmount;
      updated.raiseRate = stream.raiseRate;
      if (endAgeCleared) delete updated.endAge;
    }
    incomes = incomes.map((item) => (item === income ? updated : item));
  } else if (stream) {
    if (!newIncomeId) throw new Error(`Missing income ID for applying an estimate for ${kind}.`);
    incomeId = newIncomeId;
    for (let suffix = 2; plan.incomes.some((income) => income.id === incomeId); suffix++) {
      incomeId = `${newIncomeId}-${suffix}`;
    }
    incomes = [...incomes, { id: incomeId, kind, ...stream }];
  }
  return {
    ...plan,
    incomes,
    benefitEstimates: { ...plan.benefitEstimates, [kind]: { ...saved, ...(incomeId && { incomeId }) } },
  };
}

export function reducer(state: StoreState, action: StoreAction): StoreState {
  const workspace = state.workspace;
  switch (action.type) {
    case "plan/applySetup":
      return {
        ...state,
        workspace: {
          ...workspace,
          plan: structuredClone(action.plan),
          baseScenario: structuredClone(action.baseScenario),
        },
      };
    case "plan/setProfile": {
      const profile = { ...workspace.plan.profile, ...action.patch };
      if (action.calendarYear !== undefined)
        profile.currentAge = calculateCurrentAge(profile.birthYear, action.calendarYear);
      return { ...state, workspace: { ...workspace, plan: { ...workspace.plan, profile } } };
    }
    case "plan/setRrspDeductionLimit":
      return {
        ...state,
        workspace: { ...workspace, plan: { ...workspace.plan, rrspDeductionLimit: action.value } },
      };
    case "plan/saveBenefitEstimates": {
      const { plan } = workspace;
      const { cpp, oas } = action.estimates;
      if (!cpp && !oas) return state;
      const benefitEstimates = { ...plan.benefitEstimates };
      if (cpp) benefitEstimates.cpp = saveBenefitEstimate(cpp, benefitEstimates.cpp);
      if (oas) benefitEstimates.oas = saveBenefitEstimate(oas, benefitEstimates.oas);
      return { ...state, workspace: { ...workspace, plan: { ...plan, benefitEstimates } } };
    }
    case "plan/applyBenefitEstimates": {
      let { plan } = workspace;
      if (action.cpp) plan = applyBenefitEstimate(plan, "cpp", action.cpp, action.newIncomeIds.cpp);
      if (action.oas) plan = applyBenefitEstimate(plan, "oas", action.oas, action.newIncomeIds.oas);
      return plan === workspace.plan ? state : { ...state, workspace: { ...workspace, plan } };
    }
    case "plan/addItem":
    case "plan/updateItem":
    case "plan/removeItem": {
      const section = action.section;
      switch (section) {
        case "incomes": {
          const updated = updateSection(workspace, section, action);
          if (action.type === "plan/addItem") return { ...state, workspace: updated };
          const incomes = updated.plan.incomes;
          return {
            ...state,
            workspace: clearBenefitLinks(
              updated,
              (kind, incomeId) =>
                incomeId === action.id &&
                (action.type === "plan/removeItem" ||
                  incomes.some((income) => income.id === incomeId && income.kind !== kind)),
            ),
          };
        }
        case "accounts":
        case "assets":
        case "debts":
        case "expenses":
        case "savingsPolicy":
          return { ...state, workspace: updateSection(workspace, action.section, action) };
        default:
          return assertNever(section);
      }
    }
    case "scenario/add":
      return {
        ...state,
        workspace: { ...workspace, scenarios: [...workspace.scenarios, structuredClone(action.delta)] },
      };
    case "scenario/update":
      return {
        ...state,
        workspace: normalizeComparisonPreference({
          ...workspace,
          scenarios: workspace.scenarios.map((delta) =>
            delta.id === action.delta.id ? structuredClone(action.delta) : delta,
          ),
        }),
      };
    case "scenario/remove": {
      const scenarios = workspace.scenarios.filter((delta) => delta.id !== action.delta.id);
      return {
        ...state,
        workspace: normalizeComparisonPreference({
          ...workspace,
          scenarios,
          ...(workspace.projectionScenarioId === action.delta.id ? { projectionScenarioId: "" } : {}),
        }),
      };
    }
    case "scenario/setBase":
      return {
        ...state,
        workspace: {
          ...workspace,
          baseScenario: { ...(workspace.baseScenario ?? DEFAULT_SCENARIO_BASE), ...structuredClone(action.patch) },
        },
      };
    case "workspace/loaded":
      return { workspace: normalizeComparisonPreference(structuredClone(action.workspace)), runs: [] };
    case "projection/setHiddenColumns":
      return withOptional(state, "hiddenProjectionColumns", action.hiddenColumnIds && [...action.hiddenColumnIds]);
    case "projection/setHiddenCharts":
      return withOptional(state, "hiddenProjectionCharts", action.hiddenChartIds && [...action.hiddenChartIds]);
    case "projection/setScenarioId":
      return withOptional(state, "projectionScenarioId", action.scenarioId);
    case "projection/setRunSummaryCollapsed":
      return withOptional(state, "projectionRunSummaryCollapsed", action.collapsed);
    case "projection/setComparisonActiveTab":
      return { ...state, workspace: { ...workspace, projectionComparisonActiveTab: action.tab } };
    case "projection/setActiveTab":
      return withOptional(state, "projectionActiveTab", action.tab);
    case "projection/setComparison":
      return {
        ...state,
        workspace: normalizeComparisonPreference({ ...workspace, projectionComparison: action.selection }),
      };
    case "projection/setSankeyRange":
      return withOptional(state, "projectionSankeyRange", action.range && { ...action.range });
    case "projection/setSankeyShowAccounts":
      return { ...state, workspace: { ...workspace, projectionSankeyShowAccounts: action.showAccounts } };
    case "projection/setDollarBasis":
      return {
        ...state,
        workspace: {
          ...workspace,
          projectionTodaysDollars: action.todaysDollars,
          projectionInflationRate: action.inflationRate,
        },
      };
    case "run/store":
      return {
        ...state,
        runs: [
          ...state.runs.filter((run) => run.id !== action.record.id),
          deepFreeze(structuredClone(action.record)),
        ].slice(-20),
      };
    // Generated-run history lives beside the workspace, never inside it: resetting
    // results must not touch the plan, scenarios, base settings or preferences.
    case "run/reset":
      return state.runs.length === 0 ? state : { ...state, runs: [] };
    default:
      return assertNever(action);
  }
}
