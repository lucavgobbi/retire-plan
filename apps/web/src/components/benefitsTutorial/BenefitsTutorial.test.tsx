import { cppOasData, ympeFor, type CppEstimate } from "@retire-plan/engine";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { makeSampleWorkspace } from "../../data/samplePlan";
import type { Workspace } from "../../domain/types";
import { StoreProvider, useWorkspace } from "../../store/api";
import { SetupPlanEditor } from "../../views/plan/PlanView";
import { IncomesEditor } from "../../views/plan/sections/incomes";
import { CppStartStep } from "./steps/CppStartStep";
import type { StepProps } from "./steps/types";

function Probe() {
  const { workspace } = useWorkspace();
  return <output data-testid="plan">{JSON.stringify(workspace.plan)}</output>;
}

const THIS_YEAR = new Date().getFullYear();

function workspaceWithoutBenefits(): Workspace {
  const workspace = makeSampleWorkspace();
  workspace.plan.incomes = workspace.plan.incomes.filter(({ kind }) => kind !== "cpp" && kind !== "oas");
  return workspace;
}

function renderIncomes(initialWorkspace = workspaceWithoutBenefits(), now?: () => string) {
  return render(
    <StoreProvider initialWorkspace={initialWorkspace} now={now}>
      <IncomesEditor />
      <Probe />
    </StoreProvider>,
  );
}

const plan = () => JSON.parse(screen.getByTestId("plan").textContent ?? "{}") as Workspace["plan"];
const incomesOf = (kind: string) => plan().incomes.filter((income) => income.kind === kind);
const DIALOG = { name: "CPP & OAS estimator" };
const opener = () => screen.getByRole("button", { name: "Estimate CPP & OAS step by step" });
const openTutorial = async (focusFirst = true) => {
  const trigger = opener();
  if (focusFirst) trigger.focus();
  fireEvent.click(trigger);
  return screen.findByRole("dialog", DIALOG);
};
const button = (dialog: HTMLElement, name: string | RegExp) => within(dialog).getByRole("button", { name });
const click = (dialog: HTMLElement, name: string | RegExp) => fireEvent.click(button(dialog, name));
const progress = (dialog: HTMLElement, text: string) => within(dialog).getByText(text);
const type = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const chooseMode = (dialog: HTMLElement, label: RegExp) => fireEvent.click(within(dialog).getByLabelText(label));
const next = (dialog: HTMLElement, times = 1) => {
  for (let i = 0; i < times; i += 1) click(dialog, "Next");
};
const field = (dialog: HTMLElement, label: string | RegExp) => within(dialog).getByLabelText<HTMLInputElement>(label);

function toReview(dialog: HTMLElement) {
  next(dialog);
  chooseMode(dialog, /Quick estimate/);
  next(dialog, 5);
  expect(progress(dialog, "Step 7 of 7 · Review and apply")).toBeTruthy();
}

function workspaceWithBenefits(patch: (workspace: Workspace) => void = () => {}): Workspace {
  const workspace = makeSampleWorkspace();
  patch(workspace);
  return workspace;
}

describe("benefits tutorial", () => {
  it("opens from the Incomes section, moves between steps and focuses the step title", async () => {
    renderIncomes();
    const dialog = await openTutorial();
    const first = progress(dialog, "Step 1 of 7 · Before you start");
    expect(document.activeElement).toBe(first);
    expect(within(dialog).getByRole("link", { name: "My Service Canada Account" })).toBeTruthy();
    next(dialog);
    const second = progress(dialog, "Step 2 of 7 · Contribution history");
    expect(document.activeElement).toBe(second);
    expect(within(dialog).getByRole("group", { name: "Contribution history" })).toBeTruthy();
    click(dialog, "Back");
    expect(document.activeElement).toBe(progress(dialog, "Step 1 of 7 · Before you start"));
    expect(within(dialog).queryByRole("button", { name: "Back" })).toBeNull();
    expect(within(dialog).getByText(/Close saves your answers; it doesn’t change your income/)).toBeTruthy();
    click(dialog, "Close");
    expect(screen.queryByRole("dialog", DIALOG)).toBeNull();
    expect(document.activeElement).toBe(opener());
  });

  it("returns focus to the clicked button even when the click did not focus it", async () => {
    renderIncomes();
    const dialog = await openTutorial(false);
    expect(document.activeElement).not.toBe(opener());
    click(dialog, "Close");
    expect(document.activeElement).toBe(opener());
  });

  it("keeps Tab inside the dialog", async () => {
    renderIncomes();
    const dialog = await openTutorial();
    button(dialog, "Next").focus();
    fireEvent.keyDown(button(dialog, "Next"), { key: "Tab" });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(button(dialog, "Next"));
  });

  it("blocks Next while an answer is invalid and focuses it", async () => {
    renderIncomes();
    const dialog = await openTutorial();
    next(dialog);
    chooseMode(dialog, /Quick estimate/);
    const started = field(dialog, "I started working at age");
    type(started, "");
    expect(started.getAttribute("aria-invalid")).toBe("true");
    click(dialog, "Next");
    expect(progress(dialog, "Step 2 of 7 · Contribution history")).toBeTruthy();
    expect(document.activeElement).toBe(started);
    // Back is blocked as well, so the unfinished text is not thrown away by leaving the step.
    click(dialog, "Back");
    expect(progress(dialog, "Step 2 of 7 · Contribution history")).toBeTruthy();
    type(started, "22");
    next(dialog);
    expect(progress(dialog, "Step 3 of 7 · Future work")).toBeTruthy();
  });

  it("blocks Next when the history itself is not usable", async () => {
    renderIncomes();
    const dialog = await openTutorial();
    next(dialog);
    chooseMode(dialog, /Enter year by year/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a year" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a year" }));
    const years = within(dialog).getAllByLabelText<HTMLInputElement>(/^Year, row/);
    type(years[1]!, years[0]!.value);
    click(dialog, "Next");
    expect(progress(dialog, "Step 2 of 7 · Contribution history")).toBeTruthy();
    expect(within(dialog).getByRole("alert").textContent).toMatch(/more than once/);
    expect(plan().benefitEstimates).toBeUndefined();
  });

  it("needs an explicit choice before an empty history can be used", async () => {
    renderIncomes();
    const dialog = await openTutorial();
    next(dialog);
    click(dialog, "Next");
    expect(progress(dialog, "Step 2 of 7 · Contribution history")).toBeTruthy();
    expect(within(dialog).getByRole("alert")).toBeTruthy();
    fireEvent.click(within(dialog).getByLabelText("I have no CPP contributions yet"));
    next(dialog, 5);
    expect(within(dialog).getByText(/you have no CPP contributions before/)).toBeTruthy();
  });

  it("turns pasted text into an editable preview and reports skipped lines", async () => {
    renderIncomes();
    const dialog = await openTutorial();
    next(dialog);
    chooseMode(dialog, /Paste from my Statement/);
    expect(within(dialog).getByText(/replaces any changes you made in the table/)).toBeTruthy();
    type(
      within(dialog).getByLabelText("Paste your earnings table"),
      ["Year\tEarnings", "2018\t$55,000.00", "", "2019  $60,000", "1850\t1,000", "2019\t99"].join("\n"),
    );
    const table = within(dialog).getByRole("table", { name: "Pensionable earnings by year" });
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(within(dialog).getByText(/lines? (was|were) skipped/)).toBeTruthy();
    const earnings = within(table).getByLabelText<HTMLInputElement>("Pensionable earnings for 2018");
    expect(earnings.value).toBe("55,000");
    type(earnings, "58000");
    expect(within(table).getByLabelText<HTMLInputElement>("Pensionable earnings for 2018").value).toBe("58,000");
    fireEvent.click(within(table).getByRole("button", { name: "Remove 2019" }));
    expect(within(table).getAllByRole("row")).toHaveLength(2);
  });

  it("accepts negative history values and shows cell errors accessibly", async () => {
    renderIncomes();
    const dialog = await openTutorial();
    next(dialog);
    type(within(dialog).getByLabelText("Paste your earnings table"), "2018\t55000");
    const earnings = field(dialog, "Pensionable earnings for 2018");
    type(earnings, "-500");
    expect(earnings.getAttribute("aria-invalid")).toBeNull();
    type(earnings, "");
    expect(earnings.getAttribute("aria-invalid")).toBe("true");
    const described = document.getElementById(earnings.getAttribute("aria-describedby") ?? "");
    expect(described?.textContent).toMatch(/Enter a number/);
  });

  it("adds the first free year at or before this year", async () => {
    renderIncomes();
    const dialog = await openTutorial();
    next(dialog);
    chooseMode(dialog, /Enter year by year/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a year" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a year" }));
    const years = within(dialog)
      .getAllByLabelText<HTMLInputElement>(/^Year, row/)
      .map((input) => input.value);
    expect(years).toEqual([String(THIS_YEAR), String(THIS_YEAR - 1)]);
  });

  it("keeps invalid earnings with their own history row through deletes", async () => {
    renderIncomes();
    const dialog = await openTutorial();
    next(dialog);
    chooseMode(dialog, /Enter year by year/);
    for (let i = 0; i < 3; i += 1) click(dialog, "Add a year");

    const invalidEarnings = field(dialog, `Pensionable earnings for ${THIS_YEAR - 1}`);
    type(invalidEarnings, "");
    const editedYear = THIS_YEAR - 4;
    type(field(dialog, "Year, row 2"), String(editedYear));
    expect(field(dialog, `Pensionable earnings for ${editedYear}`)).toBe(invalidEarnings);
    click(dialog, `Remove ${THIS_YEAR}`);
    const remainingDraft = field(dialog, `Pensionable earnings for ${editedYear}`);
    expect(remainingDraft.value).toBe("");
    expect(remainingDraft.getAttribute("aria-invalid")).toBe("true");
    expect(field(dialog, `Pensionable earnings for ${THIS_YEAR - 2}`).value).toBe("0");

    click(dialog, `Remove ${editedYear}`);
    expect(field(dialog, `Pensionable earnings for ${THIS_YEAR - 2}`).value).toBe("0");
    expect(field(dialog, `Pensionable earnings for ${THIS_YEAR - 2}`).getAttribute("aria-invalid")).toBeNull();
  });

  it("seeds the year-by-year table from the current quick answers, not an older snapshot", async () => {
    renderIncomes();
    let dialog = await openTutorial();
    next(dialog);
    chooseMode(dialog, /Quick estimate/);
    fireEvent.click(within(dialog).getByLabelText(/At or above the maximum/));
    type(within(dialog).getByLabelText(/Most years I earned about this %/), "90");
    click(dialog, "Close");
    expect(plan().benefitEstimates?.cpp?.quick?.ratioOfYmpe).toBe(0.9);

    dialog = await openTutorial();
    next(dialog);
    type(within(dialog).getByLabelText(/Most years I earned about this %/), "50");
    chooseMode(dialog, /Enter year by year/);
    const table = within(dialog).getByRole("table", { name: "Pensionable earnings by year" });
    const [year] = within(table).getAllByLabelText<HTMLInputElement>(/^Year, row/);
    const [earnings] = within(table).getAllByLabelText<HTMLInputElement>(/^Pensionable earnings for/);
    // Half of that year's YMPE (the 90% snapshot would be almost twice as much).
    const expected = ympeFor(Number(year!.value), cppOasData, 0) * 0.5;
    expect(Number(earnings!.value.replace(/,/g, ""))).toBeCloseTo(expected, -1);
  });

  it("shows the CPP start-age table, the OAS amounts and the GIS caveat", async () => {
    renderIncomes();
    const dialog = await openTutorial();
    next(dialog);
    chooseMode(dialog, /Quick estimate/);
    next(dialog, 2);
    expect(within(dialog).getByText(/Child-rearing years/)).toBeTruthy();
    expect(within(dialog).getByText(/Periods of disability are out of scope/)).toBeTruthy();
    next(dialog);
    const slider = within(dialog).getByRole<HTMLInputElement>("slider");
    expect(slider.min).toBe("60");
    expect(slider.max).toBe("70");
    const table = within(dialog).getByRole("table", { name: "Monthly CPP by start age" });
    expect(within(table).getAllByRole("row").length).toBeGreaterThan(2);
    expect(within(table).getByRole("row", { name: /^65\b/ }).getAttribute("aria-current")).toBe("true");
    fireEvent.change(slider, { target: { value: "68" } });
    expect(within(table).getByRole("row", { name: /^68\b/ }).getAttribute("aria-current")).toBe("true");
    expect(within(dialog).getByText(/First additional/)).toBeTruthy();
    next(dialog);
    expect(within(dialog).getByText(/you cannot receive GIS during the delay/)).toBeTruthy();
    expect(within(dialog).getByText(/From age 75/)).toBeTruthy();
    expect(within(dialog).getByText(/will not include that increase/)).toBeTruthy();
  });

  it("labels CPP rows with the engine's start age, even when the table is truncated", () => {
    const rows = [63, 64, 65].map((startAge) => ({ startAge, monthlyTodayDollars: 100, monthlyAtStart: 110 }));
    const props = {
      draft: { cppStartAge: 64 },
      update: () => {},
      ctx: {},
      result: { cpp: null, cppByAge: rows as CppEstimate[], oas: null, errors: [] },
      targets: { cpp: { mode: "new" }, oas: { mode: "new" } },
      setTarget: () => {},
    } as unknown as StepProps;
    render(<CppStartStep {...props} />);
    const table = screen.getByRole("table", { name: "Monthly CPP by start age" });
    expect(within(table).getByRole("row", { name: /^64\b/ }).getAttribute("aria-current")).toBe("true");
    expect(within(table).queryByRole("row", { name: /^66\b/ })).toBeNull();
    expect(within(table).queryByRole("row", { name: /^70\b/ })).toBeNull();
  });

  it("applies the estimates as plan streams, then updates the same streams on a re-run", async () => {
    renderIncomes();
    let dialog = await openTutorial();
    toReview(dialog);
    expect(within(dialog).getByText(/not an entitlement decision/)).toBeTruthy();
    expect(within(dialog).getByText(/assumed inflation of 2.0%/)).toBeTruthy();
    expect(within(dialog).getByText(/A new CPP income of/)).toBeTruthy();
    click(dialog, "Apply to my plan");
    expect(screen.queryByRole("dialog", DIALOG)).toBeNull();
    const [cpp] = incomesOf("cpp");
    const [oas] = incomesOf("oas");
    expect(incomesOf("cpp")).toHaveLength(1);
    expect(incomesOf("oas")).toHaveLength(1);
    expect(cpp!.annualAmount).toBeGreaterThan(0);
    expect(cpp!.startAge).toBe(65);
    expect(oas!.startAge).toBe(65);
    expect(plan().benefitEstimates?.cpp?.incomeId).toBe(cpp!.id);
    expect(plan().benefitEstimates?.oas?.incomeId).toBe(oas!.id);

    dialog = await openTutorial();
    next(dialog);
    expect(within(dialog).getByLabelText<HTMLInputElement>(/Quick estimate/).checked).toBe(true);
    next(dialog, 3);
    fireEvent.change(within(dialog).getByRole("slider"), { target: { value: "67" } });
    next(dialog, 2);
    expect(within(dialog).getAllByText(/will be updated to/)).toHaveLength(2);
    click(dialog, "Apply to my plan");
    expect(incomesOf("cpp")).toHaveLength(1);
    expect(incomesOf("oas")).toHaveLength(1);
    expect(incomesOf("cpp")[0]).toMatchObject({ id: cpp!.id, startAge: 67 });
    expect(incomesOf("cpp")[0]!.annualAmount).not.toBe(cpp!.annualAmount);
    expect(incomesOf("oas")[0]!.id).toBe(oas!.id);
  });

  it("updates the plan's existing CPP and OAS instead of duplicating them on the first Apply", async () => {
    renderIncomes(makeSampleWorkspace());
    const dialog = await openTutorial();
    toReview(dialog);
    const cppChoice = within(dialog).getByRole("group", { name: /Which CPP income/ });
    expect(
      (within(cppChoice).getByLabelText(/Update “CPP” \(\$8,000 \/ year from age 65\)/) as HTMLInputElement).checked,
    ).toBe(true);
    click(dialog, "Apply to my plan");
    expect(incomesOf("cpp")).toHaveLength(1);
    expect(incomesOf("oas")).toHaveLength(1);
    expect(incomesOf("cpp")[0]!.id).toBe("cpp");
    expect(incomesOf("cpp")[0]!.annualAmount).not.toBe(8000);
    expect(plan().benefitEstimates?.cpp?.incomeId).toBe("cpp");
  });

  it("lets the user add a new stream instead of updating the existing one", async () => {
    renderIncomes(makeSampleWorkspace());
    const dialog = await openTutorial();
    toReview(dialog);
    const cppChoice = within(dialog).getByRole("group", { name: /Which CPP income/ });
    fireEvent.click(within(cppChoice).getByLabelText("Add a new CPP income"));
    expect(within(dialog).getByText(/A new CPP income of/)).toBeTruthy();
    click(dialog, "Apply to my plan");
    expect(incomesOf("cpp")).toHaveLength(2);
    expect(incomesOf("cpp").find(({ id }) => id === "cpp")!.annualAmount).toBe(8000);
    expect(incomesOf("oas")).toHaveLength(1);
  });

  it("updates the income whose form opened the tutorial", async () => {
    // Two CPP streams: only the one being edited should be preselected and updated.
    const workspace = workspaceWithBenefits((value) => {
      value.plan.incomes.push({
        id: "cpp-b",
        kind: "cpp",
        name: "Spouse CPP",
        annualAmount: 5000,
        startAge: 65,
        raiseRate: 0,
      });
    });
    renderIncomes(workspace);
    const card = screen
      .getAllByText(/Spouse CPP/)
      .map((node) => node.closest("li, article, section"))
      .find((node) => node?.querySelector("[data-inline-edit-trigger]"));
    fireEvent.click(within(card as HTMLElement).getByRole("button", { name: /^Edit / }));
    const guide = screen.getByText("Help estimate your CPP amount").closest("details")!;
    fireEvent.click(guide.querySelector("summary")!);
    fireEvent.click(within(guide).getByRole("button", { name: "Estimate CPP & OAS step by step" }));
    const dialog = await screen.findByRole("dialog", DIALOG);
    toReview(dialog);
    const cppChoice = within(dialog).getByRole("group", { name: /Which CPP income/ });
    expect((within(cppChoice).getByLabelText(/Spouse CPP/) as HTMLInputElement).checked).toBe(true);
    click(dialog, "Apply to my plan");
    expect(incomesOf("cpp")).toHaveLength(2);
    expect(incomesOf("cpp").find(({ id }) => id === "cpp")!.annualAmount).toBe(8000);
    expect(incomesOf("cpp").find(({ id }) => id === "cpp-b")!.annualAmount).not.toBe(5000);
    expect(plan().benefitEstimates?.cpp?.incomeId).toBe("cpp-b");
  });

  it("zeroes a linked OAS stream when a re-run is no longer eligible, and says so beforehand", async () => {
    renderIncomes();
    let dialog = await openTutorial();
    toReview(dialog);
    click(dialog, "Apply to my plan");
    const [oas] = incomesOf("oas");
    expect(oas!.annualAmount).toBeGreaterThan(0);

    dialog = await openTutorial();
    next(dialog, 5);
    type(field(dialog, /Years lived in Canada/), "5");
    expect(within(dialog).getByText(/More than 47 years is treated as 47/)).toBeTruthy();
    next(dialog);
    expect(within(dialog).getByText(/will be set to \$0/)).toBeTruthy();
    click(dialog, "Apply to my plan");
    expect(incomesOf("oas")).toHaveLength(1);
    expect(incomesOf("oas")[0]).toMatchObject({ id: oas!.id, annualAmount: 0, startAge: oas!.startAge });
    expect(plan().benefitEstimates?.oas?.incomeId).toBe(oas!.id);
  });

  it("adds no OAS stream for a first ineligible answer but keeps the answers", async () => {
    renderIncomes();
    const dialog = await openTutorial();
    next(dialog);
    chooseMode(dialog, /Quick estimate/);
    next(dialog, 4);
    type(field(dialog, /Years lived in Canada/), "5");
    next(dialog);
    expect(within(dialog).getByText(/No OAS income will be added/)).toBeTruthy();
    click(dialog, "Apply to my plan");
    expect(incomesOf("oas")).toHaveLength(0);
    expect(incomesOf("cpp")).toHaveLength(1);
    expect(plan().benefitEstimates?.oas?.input.residenceYearsAt65).toBe(5);
    expect(plan().benefitEstimates?.oas?.incomeId).toBeUndefined();
  });

  it("warns before removing an end age that falls before the new start age", async () => {
    const workspace = workspaceWithBenefits((value) => {
      value.plan.incomes = value.plan.incomes.map((income) =>
        income.id === "cpp" ? { ...income, endAge: 66 } : income,
      );
    });
    renderIncomes(workspace);
    const dialog = await openTutorial();
    next(dialog);
    chooseMode(dialog, /Quick estimate/);
    next(dialog, 3);
    fireEvent.change(within(dialog).getByRole("slider"), { target: { value: "67" } });
    next(dialog, 2);
    expect(
      within(dialog).getByText(/end age \(66\) is before the new start age, so the end age will be removed/),
    ).toBeTruthy();
    click(dialog, "Apply to my plan");
    const [cpp] = incomesOf("cpp");
    expect(cpp).toMatchObject({ id: "cpp", startAge: 67 });
    expect(cpp!.endAge).toBeUndefined();
  });

  it("accepts prefilled and fractional values that are inside the shared bounds", async () => {
    const workspace = workspaceWithBenefits((value) => {
      value.plan.incomes = value.plan.incomes.map((income) =>
        income.id === "salary" ? { ...income, endAtRetirement: false, endAge: 80 } : income,
      );
    });
    renderIncomes(workspace);
    const dialog = await openTutorial();
    next(dialog);
    chooseMode(dialog, /Quick estimate/);
    // The sample salary is above the YMPE, so the quick answer starts at the maximum; switch to a percentage.
    fireEvent.click(within(dialog).getByLabelText(/At or above the maximum/));
    const ratio = field(dialog, /Most years I earned about this %/);
    type(ratio, "99.5");
    expect(ratio.getAttribute("aria-invalid")).toBeNull();
    next(dialog);
    // Contributions end at 70, so a job that runs past that prefills no more than 71.
    const until = field(dialog, "I plan to stop contributing to CPP at age");
    expect(Number(until.value)).toBeLessThanOrEqual(71);
    expect(until.getAttribute("aria-invalid")).toBeNull();
    expect(within(dialog).getByText(/first age you no longer contribute/)).toBeTruthy();
    next(dialog, 3);
    const residence = field(dialog, /Years lived in Canada/);
    type(residence, "19.5");
    expect(residence.getAttribute("aria-invalid")).toBeNull();
  });

  it("keeps a share of the YMPE above 100% when switching the future earnings mode and back", async () => {
    renderIncomes(makeSampleWorkspace());
    const dialog = await openTutorial();
    next(dialog);
    chooseMode(dialog, /Quick estimate/);
    next(dialog);
    expect(field(dialog, "Share of the YMPE (%)").value).toMatch(/^127\.3/);
    fireEvent.click(within(dialog).getByLabelText("A yearly dollar amount"));
    expect(field(dialog, /Yearly earnings in today’s dollars/).value).toMatch(/^95,000$/);
    fireEvent.click(within(dialog).getByLabelText(/A share of the maximum pensionable earnings/));
    expect(field(dialog, "Share of the YMPE (%)").value).toMatch(/^127\.3/);
    expect(within(dialog).getByText(/add to the second additional CPP/)).toBeTruthy();
  });

  it("explains that the quick maximum counts toward both CPP tiers", async () => {
    renderIncomes();
    const dialog = await openTutorial();
    next(dialog);
    chooseMode(dialog, /Quick estimate/);
    const box = within(dialog).getByLabelText<HTMLInputElement>(/At or above the maximum/);
    if (box.checked) fireEvent.click(box);
    fireEvent.click(within(dialog).getByLabelText(/At or above the maximum/));
    expect(within(dialog).getByText(/the most that counts toward both CPP tiers/)).toBeTruthy();
  });

  it("shows the projected YMPE in quick-entry help after the last published year", async () => {
    const currentYear = Math.max(...Object.keys(cppOasData.ympe).map(Number)) + 1;
    const workspace = workspaceWithoutBenefits();
    workspace.plan.incomes = [];
    renderIncomes(workspace, () => `${currentYear}-06-01T12:00:00Z`);
    const dialog = await openTutorial();
    next(dialog);
    chooseMode(dialog, /Quick estimate/);

    const ympe = Math.round(ympeFor(currentYear, cppOasData, 0.03)).toLocaleString("en-CA");
    const earnings = field(dialog, /Most years I earned about this %/);
    const help = document.getElementById(earnings.getAttribute("aria-describedby") ?? "");
    expect(help?.textContent).toContain(`($${ympe} in ${currentYear})`);
  });

  it("warns about OAS recovery tax using the CPP from this estimate", async () => {
    // Other income alone stays under the threshold at 65; the CPP estimated here pushes it over.
    const workspace = workspaceWithoutBenefits();
    workspace.plan.profile.birthYear = THIS_YEAR - 62;
    workspace.plan.profile.currentAge = 62;
    workspace.plan.incomes = [{ id: "pension", kind: "other", annualAmount: 80_000, startAge: 62, raiseRate: 0 }];
    const dialog = await (async () => {
      renderIncomes(workspace);
      return openTutorial();
    })();
    next(dialog);
    chooseMode(dialog, /Quick estimate/);
    fireEvent.click(within(dialog).getByLabelText(/At or above the maximum/));
    next(dialog, 4);
    expect(within(dialog).getByText(/Recovery tax could reduce annual OAS/)).toBeTruthy();
    expect(within(dialog).getByText(/scheduled/i)).toBeTruthy();
  });

  it("saves the inputs on close and prefills them when reopened", async () => {
    renderIncomes();
    expect(plan().benefitEstimates).toBeUndefined();
    let dialog = await openTutorial();
    next(dialog);
    chooseMode(dialog, /Quick estimate/);
    fireEvent.click(within(dialog).getByLabelText(/At or above the maximum/));
    type(within(dialog).getByLabelText(/Most years I earned about this %/), "50");
    click(dialog, "Close");
    expect(plan().benefitEstimates?.cpp?.quick?.ratioOfYmpe).toBe(0.5);
    expect(plan().incomes.filter(({ kind }) => kind === "cpp")).toHaveLength(0);

    dialog = await openTutorial();
    next(dialog);
    expect(within(dialog).getByLabelText<HTMLInputElement>(/Quick estimate/).checked).toBe(true);
    expect(within(dialog).getByLabelText<HTMLInputElement>(/Most years I earned about this %/).value).toBe("50");
  });

  it("keeps the dialog open when Close finds an unusable history, and discards only on request", async () => {
    renderIncomes();
    const dialog = await openTutorial();
    next(dialog);
    chooseMode(dialog, /Enter year by year/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a year" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a year" }));
    const years = within(dialog).getAllByLabelText<HTMLInputElement>(/^Year, row/);
    type(years[1]!, years[0]!.value);
    click(dialog, "Close");
    expect(screen.getByRole("dialog", DIALOG)).toBeTruthy();
    expect(within(dialog).getByRole("alert").textContent).toMatch(/more than once/);
    expect(plan().benefitEstimates).toBeUndefined();
    click(dialog, "Discard changes and close");
    expect(screen.queryByRole("dialog", DIALOG)).toBeNull();
    expect(plan().benefitEstimates).toBeUndefined();
  });

  it("does not save a hidden earlier value when the visible field was blanked", async () => {
    renderIncomes();
    const dialog = await openTutorial();
    next(dialog);
    type(within(dialog).getByLabelText("Paste your earnings table"), "2018\t$40,000");
    const earnings = field(dialog, "Pensionable earnings for 2018");
    type(earnings, "");
    click(dialog, "Close");
    expect(screen.getByRole("dialog", DIALOG)).toBeTruthy();
    expect(within(dialog).getByRole("alert").textContent).toMatch(/not valid/);
    expect(plan().benefitEstimates).toBeUndefined();
    type(earnings, "41000");
    click(dialog, "Close");
    expect(screen.queryByRole("dialog", DIALOG)).toBeNull();
    expect(plan().benefitEstimates?.cpp?.input.history).toEqual([{ year: 2018, pensionableEarnings: 41000 }]);
    expect(incomesOf("cpp")).toHaveLength(0);
  });

  it("closes with Escape only once", async () => {
    renderIncomes();
    const dialog = await openTutorial();
    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("dialog", DIALOG)).toBeNull();
    expect(plan().benefitEstimates).toBeUndefined();
  });

  it("opens from the CPP and OAS amount guides on an income", async () => {
    renderIncomes();
    fireEvent.click(screen.getByRole("button", { name: "Add income" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "CPP" }));
    const guide = screen.getByText("Help estimate your CPP amount").closest("details")!;
    fireEvent.click(guide.querySelector("summary")!);
    const link = within(guide).getByRole("button", { name: "Estimate CPP & OAS step by step" });
    fireEvent.click(link);
    expect(await screen.findByRole("dialog", DIALOG)).toBeTruthy();
  });

  it("shows the recovery warning for the targets chosen on Review, not only for the default ones", async () => {
    // Replacing the existing CPP stays under the threshold; keeping it and adding a new stream crosses it.
    const workspace = workspaceWithoutBenefits();
    workspace.plan.profile.birthYear = THIS_YEAR - 62;
    workspace.plan.profile.currentAge = 62;
    workspace.plan.incomes = [
      { id: "pension", kind: "other", annualAmount: 67_000, startAge: 62, raiseRate: 0 },
      { id: "cpp", kind: "cpp", annualAmount: 8_000, startAge: 65, raiseRate: 0 },
    ];
    renderIncomes(workspace);
    const dialog = await openTutorial();
    next(dialog);
    chooseMode(dialog, /Quick estimate/);
    fireEvent.click(within(dialog).getByLabelText(/At or above the maximum/));
    next(dialog, 5);
    expect(progress(dialog, "Step 7 of 7 · Review and apply")).toBeTruthy();
    expect(within(dialog).queryByText(/Recovery tax could reduce annual OAS/)).toBeNull();
    const cppChoice = within(dialog).getByRole("group", { name: /Which CPP income/ });
    fireEvent.click(within(cppChoice).getByLabelText(/Add a new CPP income/));
    expect(within(dialog).getByText(/Recovery tax could reduce annual OAS/)).toBeTruthy();
    fireEvent.click(within(cppChoice).getByLabelText(/Update/));
    expect(within(dialog).queryByText(/Recovery tax could reduce annual OAS/)).toBeNull();
  });

  it("keeps the applied benefit fields when the income form it was opened from is edited right after", async () => {
    const workspace = workspaceWithBenefits((value) => {
      const cpp = value.plan.incomes.find(({ kind }) => kind === "cpp")!;
      cpp.name = "Main CPP";
      cpp.annualAmount = 0;
      cpp.endAge = 66;
      cpp.raiseRate = 0;
    });
    renderIncomes(workspace);
    const card = screen
      .getAllByText(/Main CPP/)
      .map((node) => node.closest("li, article, section"))
      .find((node) => node?.querySelector("[data-inline-edit-trigger]"));
    fireEvent.click(within(card as HTMLElement).getByRole("button", { name: /^Edit / }));
    const guide = screen.getByText("Help estimate your CPP amount").closest("details")!;
    fireEvent.click(guide.querySelector("summary")!);
    const link = within(guide).getByRole("button", { name: "Estimate CPP & OAS step by step" });
    link.focus();
    fireEvent.click(link);
    const dialog = await screen.findByRole("dialog", DIALOG);
    next(dialog);
    chooseMode(dialog, /Quick estimate/);
    next(dialog, 3);
    type(dialog.querySelector<HTMLInputElement>("#tutorial-cpp-age")!, "67");
    next(dialog, 2);
    // The edit arrives from the opener's own focus event, i.e. while focus is restored and before any passive effect.
    const name = screen.getByLabelText<HTMLInputElement>(/^Name/);
    link.addEventListener("focus", () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Renamed CPP");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    click(dialog, "Apply to my plan");
    const after = incomesOf("cpp").find(({ id }) => id === "cpp")!;
    expect(after.name).toBe("Renamed CPP");
    expect(after.startAge).toBe(67);
    expect(after.annualAmount).toBeGreaterThan(0);
    expect(after.endAge).toBeUndefined();
    expect(after.raiseRate).toBeGreaterThan(0);
  });

  it("hides the tutorial in the setup wizard's detailed income editor", () => {
    render(
      <StoreProvider initialWorkspace={workspaceWithBenefits()}>
        <SetupPlanEditor step="Income" />
      </StoreProvider>,
    );
    expect(screen.queryByRole("button", { name: "Estimate CPP & OAS step by step" })).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: /^Edit / })[0]!);
    expect(screen.queryByText("Estimate CPP & OAS step by step")).toBeNull();
  });

  it("keeps Escape and cancel inside the tutorial when it is nested in another dialog", async () => {
    const outerKey = vi.fn();
    const outerCancel = vi.fn();
    render(
      <StoreProvider initialWorkspace={workspaceWithoutBenefits()}>
        <dialog open onKeyDown={outerKey} onCancel={outerCancel}>
          <IncomesEditor />
        </dialog>
      </StoreProvider>,
    );
    const dialog = await openTutorial();
    next(dialog);
    chooseMode(dialog, /Quick estimate/);
    const age = field(dialog, "I started working at age");
    type(age, "");
    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(outerKey).not.toHaveBeenCalled();
    expect(outerCancel).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", DIALOG)).toBeTruthy();
  });

  describe("child-rearing inputs", () => {
    /** A saved estimate whose history has two low years around a child born in 2012, so the drop-out helps at 63. */
    function workspaceWithChild(): Workspace {
      const workspace = workspaceWithoutBenefits();
      workspace.plan.benefitEstimates = {
        cpp: {
          historyEntryMode: "table",
          input: {
            birthYear: workspace.plan.profile.birthYear,
            history: [
              { year: 2010, pensionableEarnings: 40_000 },
              { year: 2025, pensionableEarnings: 40_000 },
            ],
            startAge: 63,
            wageGrowth: 0.03,
            childRearing: [{ childBirthYear: 2012 }],
            futureEarnings: { untilAge: 59, annual: 30_000 },
          },
        },
      };
      return workspace;
    }
    const toAdjustments = async (workspace = workspaceWithChild()) => {
      renderIncomes(workspace);
      const dialog = await openTutorial();
      next(dialog, 3);
      expect(progress(dialog, "Step 4 of 7 · Optional adjustments")).toBeTruthy();
      return dialog;
    };

    it("lists saved children as primary caregiver and shows what they change", async () => {
      const dialog = await toAdjustments();
      expect(field(dialog, "Child 1 birth year").value).toBe("2012");
      const caregiver = within(dialog).getByLabelText<HTMLInputElement>("I was the primary caregiver");
      expect(caregiver.checked).toBe(true);
      expect(
        within(dialog).getByText(/Child-rearing raises your estimate by \$[\d,.]+\/month \(today’s \$\)/),
      ).toBeTruthy();
      expect(within(dialog).getByText(/months are left out of your average/)).toBeTruthy();
      expect(
        within(dialog).getByText(/Children you leave unchecked are not used in the estimate and are not saved/),
      ).toBeTruthy();
      expect(within(dialog).queryByText(/coming in a later update/)).toBeNull();
      expect(within(dialog).getByText(/Periods of disability are out of scope/)).toBeTruthy();
      fireEvent.click(caregiver);
      expect(within(dialog).getByText(/Child-rearing doesn’t change your estimate/)).toBeTruthy();
    });

    it("adds and removes child rows, validates the birth year and saves only checked children", async () => {
      const dialog = await toAdjustments();
      click(dialog, "Add a child");
      const added = field(dialog, "Child 2 birth year");
      const addedCaregiver = within(dialog).getAllByLabelText<HTMLInputElement>("I was the primary caregiver")[1]!;
      expect(addedCaregiver.checked).toBe(true);
      type(added, "1990");
      next(dialog);
      expect(document.activeElement).toBe(added);
      expect(progress(dialog, "Step 4 of 7 · Optional adjustments")).toBeTruthy();
      type(added, "2015");
      fireEvent.click(addedCaregiver);
      // Removing the first child keeps the second row's own text and choice.
      click(dialog, "Remove child 1");
      expect(field(dialog, "Child 1 birth year").value).toBe("2015");
      expect(within(dialog).getByLabelText<HTMLInputElement>("I was the primary caregiver").checked).toBe(false);
      click(dialog, "Add a child");
      type(field(dialog, "Child 2 birth year"), "2018");
      click(dialog, "Close");
      expect(screen.queryByRole("dialog", DIALOG)).toBeNull();
      expect(plan().benefitEstimates?.cpp?.input.childRearing).toEqual([{ childBirthYear: 2018 }]);
    });

    it("hides the effect while a child birth year is invalid and brings it back once corrected", async () => {
      const dialog = await toAdjustments();
      const year = field(dialog, "Child 1 birth year");
      const effectText = () => within(dialog).getByRole("status").textContent ?? "";
      expect(effectText()).toMatch(/raises your estimate by/);
      type(year, "1900");
      expect(year.getAttribute("aria-invalid")).toBe("true");
      expect(effectText()).toMatch(/Fix the birth years above/);
      expect(effectText()).not.toMatch(/raises your estimate|left out of your average/);
      type(year, "2012");
      expect(effectText()).toMatch(/raises your estimate by/);
      expect(effectText()).not.toMatch(/Fix the birth years above/);
    });

    it("limits the list to 20 children", async () => {
      const dialog = await toAdjustments();
      for (let i = 0; i < 19; i += 1) click(dialog, "Add a child");
      expect((button(dialog, "Add a child") as HTMLButtonElement).disabled).toBe(true);
      expect(within(dialog).getByText(/up to 20 children/)).toBeTruthy();
    });
  });

  describe("CPP start age break-even and chart", () => {
    it("explains the break-even against 65 in both directions and marks the selected bar", async () => {
      renderIncomes();
      const dialog = await openTutorial();
      next(dialog);
      chooseMode(dialog, /Quick estimate/);
      next(dialog, 3);
      const slider = dialog.querySelector<HTMLInputElement>("#tutorial-cpp-age")!;
      const section = () => within(dialog).getByRole("region", { name: /Break-even compared with starting at 65/ });
      expect(section().textContent).toMatch(/comparison point/);
      type(slider, "67");
      expect(section().textContent).toMatch(/Waiting until 67 instead of 65 catches up in total at age \d+/);
      type(slider, "62");
      expect(section().textContent).toMatch(
        /Starting at 62 pays more in total until age \d+.*starting at 65 comes out ahead/,
      );
      const table = within(dialog).getByRole("table", { name: "Monthly CPP by start age" });
      expect(within(table).getByRole("columnheader", { name: "Break-even vs 65" })).toBeTruthy();
      expect(within(within(table).getByRole("row", { name: /^62\b/ })).getByText(/^age \d+/)).toBeTruthy();
      expect(within(within(table).getByRole("row", { name: /^65\b/ })).getByText("Comparison age")).toBeTruthy();
      const chart = within(dialog).getByRole("img", { name: /Monthly CPP in today’s dollars by start age/ });
      expect(chart.getAttribute("aria-label")).toMatch(/Selected age 62: \$[\d,]+/);
      expect(chart.querySelectorAll("rect")).toHaveLength(11);
      const selected = chart.querySelectorAll("[data-selected='true']");
      expect(selected).toHaveLength(1);
      expect(selected[0]!.getAttribute("data-age")).toBe("62");
      expect(chart.querySelector("title")?.textContent).toMatch(/Monthly CPP/);
    });

    const props = (cppStartAge: number, amounts: Record<number, number>) =>
      ({
        draft: { cppStartAge },
        update: () => {},
        ctx: {},
        result: {
          cpp: null,
          cppByAge: Object.entries(amounts).map(([age, monthly]) => ({
            startAge: Number(age),
            monthlyTodayDollars: monthly,
            monthlyAtStart: monthly,
          })) as CppEstimate[],
          oas: null,
          errors: [],
        },
        targets: { cpp: { mode: "new" }, oas: { mode: "new" } },
        setTarget: () => {},
      }) as unknown as StepProps;

    const sentence = () => screen.getByRole("region", { name: /Break-even/ }).textContent ?? "";

    it("says so when there is no break-even age or nothing to compare with", () => {
      const equal = render(<CppStartStep {...props(64, { 64: 100, 65: 100, 66: 100 })} />);
      expect(sentence()).toMatch(/same amount each month, so there is no break-even age/);
      equal.unmount();
      const late = render(<CppStartStep {...props(66, { 65: 100, 66: 100 })} />);
      expect(sentence()).toMatch(/same amount each month, so there is no break-even age/);
      late.unmount();
      const ahead = render(<CppStartStep {...props(60, { 60: 500, 65: 400 })} />);
      expect(sentence()).toMatch(/Starting at 60 pays more each month than starting at 65/);
      ahead.unmount();
      const lower = render(<CppStartStep {...props(70, { 65: 500, 70: 400 })} />);
      expect(sentence()).toMatch(/Starting at 65 pays more each month than starting at 70/);
      lower.unmount();
      render(<CppStartStep {...props(66, { 66: 100, 67: 110 })} />);
      expect(sentence()).toMatch(/no age 65 estimate/);
    });

    it("explains a zero head start in both directions", () => {
      const early = render(<CppStartStep {...props(60, { 60: 0, 65: 291.85 })} />);
      expect(sentence()).toMatch(/Starting at 60 pays nothing, so starting at 65 pays more from its first payment/);
      expect(sentence()).not.toMatch(/stays ahead|same/);
      early.unmount();
      render(<CppStartStep {...props(67, { 65: 0, 67: 120 })} />);
      expect(sentence()).toMatch(/Starting at 65 pays nothing, so starting at 67 pays more from its first payment/);
    });

    it("says there is no catch-up by age 100 when the crossing is beyond the horizon", () => {
      // Head start 60 x 100 = 6,000; a $0.01 gain needs 600,000 months.
      const early = render(<CppStartStep {...props(60, { 60: 100, 65: 100.01 })} />);
      expect(sentence()).toMatch(/Starting at 65 does not catch up with starting at 60 by age 100/);
      early.unmount();
      render(<CppStartStep {...props(70, { 65: 100, 70: 100.01 })} />);
      expect(sentence()).toMatch(/Starting at 70 does not catch up with starting at 65 by age 100/);
    });
  });
});
