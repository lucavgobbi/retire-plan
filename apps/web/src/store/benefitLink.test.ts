import { describe, expect, it } from "vitest";
import { createEmptyWorkspace } from "../domain/defaults";
import type { Plan } from "../domain/types";
import { resolveBenefitLink } from "./benefitLink";
import { parsePlanFile, buildPlanFile } from "../storage/exportImport";

const cppInput = {
  birthYear: 1981,
  history: [],
  futureEarnings: { untilAge: 65, ratioOfYmpe: 1 },
  startAge: 65,
  wageGrowth: 0.03,
};
const oasInput = { birthYear: 1981, residenceYearsAt65: 40, livingInCanada: true, startAge: 65, cpi: 0.02 };

function planWith(cppKind: "cpp" | "other", oasId: string | undefined): Plan {
  const { plan } = createEmptyWorkspace();
  plan.incomes = [
    { id: "a", kind: cppKind, annualAmount: 1, startAge: 65, raiseRate: 0 },
    { id: "b", kind: "oas", annualAmount: 1, startAge: 65, raiseRate: 0 },
  ];
  plan.benefitEstimates = {
    cpp: { input: cppInput, incomeId: "a" },
    oas: { input: oasInput, ...(oasId === undefined ? {} : { incomeId: oasId }) },
  };
  return plan;
}

describe("resolveBenefitLink", () => {
  it("returns the income when id and kind both match", () => {
    const plan = planWith("cpp", "b");
    expect(resolveBenefitLink(plan, "cpp")).toBe(plan.incomes[0]);
    expect(resolveBenefitLink(plan, "oas")).toBe(plan.incomes[1]);
  });

  it("treats no link, a dangling id and a wrong-kind match as unlinked", () => {
    expect(resolveBenefitLink(planWith("cpp", undefined), "oas")).toBeUndefined();
    expect(resolveBenefitLink(planWith("cpp", "gone"), "oas")).toBeUndefined();
    expect(resolveBenefitLink(planWith("other", "b"), "cpp")).toBeUndefined();
    const crossed = planWith("cpp", "a");
    expect(resolveBenefitLink(crossed, "oas")).toBeUndefined();
    delete crossed.benefitEstimates;
    expect(resolveBenefitLink(crossed, "cpp")).toBeUndefined();
  });

  it("treats a wrong-kind link as unlinked after an export/import round trip", () => {
    const workspace = createEmptyWorkspace();
    workspace.plan = planWith("other", "b");
    const imported = parsePlanFile(JSON.parse(JSON.stringify(buildPlanFile(workspace))));
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.workspace.plan.benefitEstimates?.cpp?.incomeId).toBe("a");
    expect(resolveBenefitLink(imported.workspace.plan, "cpp")).toBeUndefined();
    expect(resolveBenefitLink(imported.workspace.plan, "oas")?.id).toBe("b");
  });

  it.each([
    ["cpp", "other"],
    ["other", "cpp"],
    ["cpp", "cpp"],
  ] as const)("imports duplicate income IDs in %s / %s order as unlinked", (firstKind, secondKind) => {
    const workspace = createEmptyWorkspace();
    workspace.plan = planWith(firstKind, "b");
    workspace.plan.incomes.splice(1, 0, { id: "a", kind: secondKind, annualAmount: 2, startAge: 65, raiseRate: 0 });

    const imported = parsePlanFile(JSON.parse(JSON.stringify(buildPlanFile(workspace))));
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    const { plan } = imported.workspace;
    expect(plan.incomes.filter(({ id }) => id === "a").map(({ kind }) => kind)).toEqual([firstKind, secondKind]);
    expect(plan.benefitEstimates?.cpp?.incomeId).toBe("a");
    expect(resolveBenefitLink(plan, "cpp")).toBeUndefined();
    expect(resolveBenefitLink(plan, "oas")?.id).toBe("b");
  });
});
