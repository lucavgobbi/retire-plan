import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import App from "../App";
import { makeSampleWorkspace } from "../data/samplePlan";
import { DEFAULT_SCENARIO_BASE } from "../domain/defaults";
import { createMemoryStorageProvider } from "../storage";

const findWizard = () => screen.findByRole("dialog", { name: "Setup wizard" });
const action = (wizard: HTMLElement, name: string | RegExp) =>
  fireEvent.click(within(wizard).getByRole("button", { name }));
const step = (wizard: HTMLElement, name: string) => within(within(wizard).getByRole("group", { name }));
const advance = (wizard: HTMLElement) => action(wizard, /^(Next|Skip for now|Add and continue)$/);
const birth = (wizard: HTMLElement) =>
  step(wizard, "Profile").getByLabelText<HTMLInputElement>("What year were you born?");
const retirement = (wizard: HTMLElement) =>
  step(wizard, "Profile").getByLabelText<HTMLInputElement>("At what age do you expect to retire?");
const enterBirth = (wizard: HTMLElement) =>
  fireEvent.change(birth(wizard), { target: { value: String(new Date().getFullYear() - 48) } });
const openDetails = (scope: ReturnType<typeof within>) =>
  fireEvent.click(
    scope.getByText(/^(Open detailed editor|Review entries or edit details|Review investment assumptions)/),
  );
const advanceToSettings = (wizard: HTMLElement) => {
  for (const name of ["Accounts", "Assets", "Debts", "Income", "Expenses", "Savings", "Projection settings"]) {
    advance(wizard);
    expect(within(wizard).getByRole("group", { name })).toBeTruthy();
  }
};

describe("setup wizard", () => {
  it("opens on fresh storage, keeps draft and untouched sample out of storage, and reopens after reload", async () => {
    vi.useFakeTimers();
    try {
      const provider = createMemoryStorageProvider();
      const save = vi.spyOn(provider, "save");
      const first = render(<App storageProvider={provider} />);
      await act(async () => {});
      const wizard = screen.getByRole("dialog", { name: "Setup wizard" });
      const progress = within(wizard).getByText("Step 1 of 8 · Profile");
      expect(document.activeElement).toBe(progress);
      expect(screen.queryByRole("main")).toBeNull();
      birth(wizard).focus();
      fireEvent.keyDown(birth(wizard), { key: "Tab", shiftKey: true });
      expect(document.activeElement).toBe(within(wizard).getByRole("button", { name: "Next" }));
      fireEvent.change(step(wizard, "Profile").getByLabelText("How far ahead should we look?"), {
        target: { value: "110" },
      });
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(save).not.toHaveBeenCalled();
      fireEvent.keyDown(wizard, { key: "Escape" });
      expect(screen.queryByRole("dialog", { name: "Setup wizard" })).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Run setup wizard" }));
      expect(screen.getByText(/Sample plan — edit the example/)).toBeTruthy();
      expect(screen.getByLabelText<HTMLInputElement>("Projection end age").value).toBe("95");
      fireEvent.click(screen.getByRole("button", { name: "Run setup wizard" }));
      const reopened = screen.getByRole("dialog", { name: "Setup wizard" });
      expect(birth(reopened).value).toBe("");
      enterBirth(reopened);
      advance(reopened);
      expect(step(reopened, "Accounts").getByRole("button", { name: "Yes, add an account" })).toBeTruthy();
      action(reopened, "Cancel");
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(save).not.toHaveBeenCalled();
      expect((await provider.load()).kind).toBe("fresh");
      first.unmount();
      render(<App storageProvider={provider} />);
      await act(async () => {});
      expect(screen.getByRole("dialog", { name: "Setup wizard" })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows one add entry point and preserves a guided draft while the detailed editor is open", async () => {
    render(<App storageProvider={createMemoryStorageProvider()} />);
    const wizard = await findWizard();
    enterBirth(wizard);
    advance(wizard);
    const accounts = step(wizard, "Accounts");
    const guidedButton = "Yes, add an account";
    expect(accounts.getByText("Open detailed editor").closest("details")?.open).toBe(false);
    openDetails(accounts);
    await waitFor(() => expect(accounts.queryByRole("button", { name: guidedButton })).toBeNull());
    expect(accounts.getByRole("button", { name: "Add account" })).toBeTruthy();

    openDetails(accounts);
    fireEvent.click(await accounts.findByRole("button", { name: guidedButton }));
    const balance = accounts.getByRole<HTMLInputElement>("spinbutton", { name: "How much is in it today?" });
    fireEvent.change(balance, { target: { value: "25000" } });
    expect(within(wizard).getByRole("button", { name: "Add and continue" })).toBeTruthy();
    openDetails(accounts);
    await waitFor(() => expect(accounts.queryByRole("button", { name: "Add this account" })).toBeNull());
    expect(within(wizard).queryByRole("button", { name: "Add and continue" })).toBeNull();
    openDetails(accounts);
    await accounts.findByRole("button", { name: "Add this account" });
    expect(balance.value).toBe("25000");
  });

  it("uses the sample values after the user explicitly keeps the sample", async () => {
    const provider = createMemoryStorageProvider();
    render(<App storageProvider={provider} />);
    action(await findWizard(), "Cancel");
    fireEvent.click(screen.getByRole("button", { name: "Keep sample plan" }));
    await waitFor(async () => expect((await provider.load()).kind).toBe("loaded"), { timeout: 2_000 });
    fireEvent.click(screen.getByRole("button", { name: "Run setup wizard" }));
    const wizard = await findWizard();
    expect(step(wizard, "Profile").getByLabelText<HTMLInputElement>("How far ahead should we look?").value).toBe("95");
    advance(wizard);
    openDetails(step(wizard, "Accounts"));
    expect(step(wizard, "Accounts").getByRole("region", { name: "TFSA account summary" })).toBeTruthy();
  });

  it("starts with clean finances, preserves pending text across Back, and saves the chosen settings before dismissal", async () => {
    const provider = createMemoryStorageProvider();
    const first = render(<App storageProvider={provider} />);
    const wizard = await findWizard();
    expect(birth(wizard).value).toBe("");
    advance(wizard);
    expect(birth(wizard).validity.valueMissing).toBe(true);
    const birthYear = new Date().getFullYear() - 48;
    enterBirth(wizard);
    advance(wizard);
    const accounts = step(wizard, "Accounts");
    expect(accounts.queryByRole("spinbutton")).toBeNull();
    expect(accounts.getByText("Open detailed editor").closest("details")?.open).toBe(false);
    action(wizard, "Yes, add an account");
    const balance = () => accounts.getByLabelText<HTMLInputElement>("How much is in it today?");
    fireEvent.change(balance(), { target: { value: "-25" } });
    advance(wizard);
    expect(balance().validity.rangeUnderflow).toBe(true);
    action(wizard, "Back");
    advance(wizard);
    expect(balance().value).toBe("-25");
    fireEvent.change(balance(), { target: { value: "250" } });
    advance(wizard);
    for (const name of ["Assets", "Debts", "Income"]) {
      const topic = step(wizard, name);
      expect(topic.queryByRole("spinbutton")).toBeNull();
      if (name === "Debts") {
        openDetails(topic);
        expect(topic.getByRole("heading", { name: "Debts", level: 2 })).toBeTruthy();
      }
      action(wizard, "Skip for now");
    }
    action(wizard, "Yes, add an expense");
    fireEvent.change(step(wizard, "Expenses").getByLabelText("How much do you spend per month?"), {
      target: { value: "3400" },
    });
    action(wizard, "Add and continue");
    action(wizard, "Skip for now");
    const settings = step(wizard, "Projection settings");
    expect(settings.getByText(/Review investment assumptions/).closest("details")?.open).toBe(false);
    openDetails(settings);
    fireEvent.change(settings.getByLabelText("Base simulation mode"), { target: { value: "historical" } });
    const historicalStart = settings.getByLabelText<HTMLInputElement>("Base historical start year");
    const startYear = Number(historicalStart.max) + 1;
    fireEvent.change(historicalStart, { target: { value: String(startYear) } });
    expect(settings.queryByLabelText("Base equity return (%)")).toBeNull();
    action(wizard, "Finish");
    expect(settings.getByText(/latest full window for this plan/)).toBeTruthy();
    for (let i = 0; i < 7; i += 1) action(wizard, "Back");
    fireEvent.change(step(wizard, "Profile").getByLabelText("How far ahead should we look?"), {
      target: { value: "99" },
    });
    fireEvent.change(retirement(wizard), { target: { value: "62" } });
    advanceToSettings(wizard);
    expect(settings.queryByRole("alert")).toBeNull();
    expect(historicalStart.value).toBe(startYear.toLocaleString("en-CA"));
    fireEvent.change(settings.getByLabelText("Base simulation mode"), { target: { value: "montecarlo" } });
    fireEvent.change(settings.getByLabelText("Base Monte Carlo seed"), { target: { value: "" } });
    action(wizard, "Finish");
    expect(settings.getByText(/seed must be an unsigned/)).toBeTruthy();
    expect((await provider.load()).kind).toBe("fresh");
    fireEvent.change(settings.getByLabelText("Base Monte Carlo seed"), { target: { value: "42" } });
    action(wizard, "Finish");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Setup wizard" })).toBeNull());
    expect(await provider.load()).toMatchObject({
      kind: "loaded",
      workspace: {
        meta: { name: "My plan" },
        plan: {
          profile: { birthYear, currentAge: 48 },
          accounts: [{ type: "tfsa", balance: 250 }],
          assets: [],
          debts: [],
          incomes: [],
          expenses: [{ annualAmount: 40_800 }],
          savingsPolicy: [],
        },
        scenarios: [],
        baseScenario: {
          retirementAge: 62,
          simMode: "montecarlo",
          mcConfig: { seed: 42 },
          historicalConfig: { startYear },
        },
      },
    });
    first.unmount();
    render(<App storageProvider={provider} />);
    const trigger = await screen.findByRole("button", { name: "Run setup wizard" });
    expect(screen.queryByRole("dialog", { name: "Setup wizard" })).toBeNull();
    fireEvent.click(trigger);
    const reopened = await findWizard();
    expect(birth(reopened).value).toBe(String(birthYear));
    advanceToSettings(reopened);
    openDetails(step(reopened, "Projection settings"));
    expect(step(reopened, "Projection settings").getByLabelText<HTMLInputElement>("Base Monte Carlo seed").value).toBe(
      "42",
    );
  });

  it("opens saved workspaces only on request and preserves unrelated workspace settings on cancel and finish", async () => {
    const provider = createMemoryStorageProvider({ now: () => "2026-01-01T00:00:00.000Z" });
    const original = {
      ...makeSampleWorkspace({ id: "my-workspace", name: "Saved workspace" }),
      baseScenario: { ...DEFAULT_SCENARIO_BASE, retirementAge: 61 },
      projectionActiveTab: "cashflow" as const,
      projectionScenarioId: "sample",
      projectionComparison: { baselineId: "", alternativeIds: ["sample"] },
      projectionSankeyShowAccounts: true,
      hiddenProjectionCharts: ["tax-stack"],
      hiddenProjectionColumns: ["income"],
    };
    original.plan.profile.currentAge = new Date().getFullYear() - original.plan.profile.birthYear;
    original.plan.incomes[0]!.employmentContribution = {
      accountId: null,
      personal: { mode: "fixed", value: 50 },
      company: { mode: "match", value: 1 },
    };
    await provider.save(original);
    const saved = await provider.load();
    if (saved.kind !== "loaded") throw new Error("Expected a saved workspace");
    render(<App storageProvider={provider} />);
    const trigger = await screen.findByRole("button", { name: "Run setup wizard" });
    expect(screen.queryByRole("dialog", { name: "Setup wizard" })).toBeNull();
    fireEvent.click(trigger);
    let wizard = await findWizard();
    expect(retirement(wizard).value).toBe("61");
    fireEvent.change(retirement(wizard), { target: { value: "63" } });
    advanceToSettings(wizard);
    action(wizard, "Cancel");
    expect(await provider.load()).toEqual(saved);
    fireEvent.click(trigger);
    wizard = await findWizard();
    expect(retirement(wizard).value).toBe("61");
    fireEvent.change(retirement(wizard), { target: { value: "64" } });
    for (let i = 0; i < 4; i += 1) advance(wizard);
    const income = step(wizard, "Income");
    openDetails(income);
    fireEvent.click(
      within(income.getByRole("region", { name: "Employment summary" })).getByRole("button", {
        name: "Edit Employment",
      }),
    );
    expect(income.getByText(/Choose an existing RRSP destination/)).toBeTruthy();
    for (let i = 0; i < 3; i += 1) advance(wizard);
    action(wizard, "Finish");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Setup wizard" })).toBeNull());
    expect(await provider.load()).toEqual({
      kind: "loaded",
      workspace: { ...saved.workspace, baseScenario: { ...saved.workspace.baseScenario, retirementAge: 64 } },
    });
  });

  it("retains the wizard draft and can retry when Finish fails to persist", async () => {
    const provider = createMemoryStorageProvider();
    vi.spyOn(provider, "save").mockRejectedValueOnce(new Error("Storage is full"));
    render(<App storageProvider={provider} />);
    const wizard = await findWizard();
    enterBirth(wizard);
    fireEvent.change(retirement(wizard), { target: { value: "67" } });
    advanceToSettings(wizard);
    action(wizard, "Finish");
    expect((await within(wizard).findByRole("alert")).textContent).toContain("Storage is full");
    expect(step(wizard, "Projection settings").getByText("67")).toBeTruthy();
    expect((await provider.load()).kind).toBe("fresh");
    action(wizard, "Finish");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Setup wizard" })).toBeNull());
    expect(await provider.load()).toMatchObject({
      kind: "loaded",
      workspace: { baseScenario: { retirementAge: 67 } },
    });
  });

  it("treats the inherited base settings as unchanged when rerunning setup on an older workspace", async () => {
    vi.useFakeTimers();
    try {
      const provider = createMemoryStorageProvider();
      await provider.save(makeSampleWorkspace());
      const save = vi.spyOn(provider, "save");
      render(<App storageProvider={provider} />);
      await act(async () => {});
      fireEvent.click(screen.getByRole("button", { name: "Run setup wizard" }));
      const wizard = screen.getByRole("dialog", { name: "Setup wizard" });
      expect(retirement(wizard).value).toBe(String(DEFAULT_SCENARIO_BASE.retirementAge));
      advanceToSettings(wizard);
      action(wizard, "Finish");
      expect(screen.queryByRole("dialog", { name: "Setup wizard" })).toBeNull();
      expect(save).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  describe("CPP & OAS estimator entry", () => {
    const ESTIMATOR = { name: "CPP & OAS estimator" };
    const estimator = () => screen.findByRole("dialog", ESTIMATOR);
    const click = (dialog: HTMLElement, name: string | RegExp) =>
      fireEvent.click(within(dialog).getByRole("button", { name }));
    async function addCpp() {
      const provider = createMemoryStorageProvider();
      render(<App storageProvider={provider} />);
      const wizard = await findWizard();
      enterBirth(wizard);
      for (let i = 0; i < 4; i += 1) advance(wizard);
      const income = step(wizard, "Income");
      expect(income.queryByRole("button", { name: "Estimate it step by step" })).toBeNull();
      action(wizard, "Yes, add an income source");
      expect(income.queryByRole("button", { name: "Estimate it step by step" })).toBeNull();
      fireEvent.change(income.getByLabelText("What kind of income is it?"), { target: { value: "cpp" } });
      return { provider, wizard, income };
    }
    const toReview = (dialog: HTMLElement) => {
      click(dialog, "Next");
      fireEvent.click(within(dialog).getByLabelText(/Quick estimate/));
      for (let i = 0; i < 5; i += 1) click(dialog, "Next");
    };

    it("offers the estimator when adding CPP or OAS, not for other income, and keeps the generic entries hidden", async () => {
      const { wizard, income } = await addCpp();
      expect(income.getByRole("button", { name: "Estimate it step by step" })).toBeTruthy();
      fireEvent.change(income.getByLabelText("What kind of income is it?"), { target: { value: "oas" } });
      expect(income.getByRole("button", { name: "Estimate it step by step" })).toBeTruthy();
      fireEvent.change(income.getByLabelText("What kind of income is it?"), { target: { value: "other" } });
      expect(income.queryByRole("button", { name: "Estimate it step by step" })).toBeNull();
      openDetails(income);
      expect(within(wizard).queryByRole("button", { name: "Estimate CPP & OAS step by step" })).toBeNull();
    });

    it("applies to the wizard's draft plan, returns focus to the wizard, and saves with Finish", async () => {
      const { provider, wizard, income } = await addCpp();
      click(wizard, "Estimate it step by step");
      const dialog = await estimator();
      expect(document.activeElement).toBe(within(dialog).getByText(/^Step 1 of 7/));
      toReview(dialog);
      click(dialog, "Apply to my plan");
      expect(screen.queryByRole("dialog", ESTIMATOR)).toBeNull();
      expect(income.queryByLabelText("How much do you receive in a year?")).toBeNull();
      expect(wizard.contains(document.activeElement)).toBe(true);
      expect(screen.getByRole("dialog", { name: "Setup wizard" })).toBeTruthy();
      expect(income.getByText(/^2 entries in your plan\./)).toBeTruthy();
      expect((await provider.load()).kind).toBe("fresh");
      for (const name of ["Expenses", "Savings", "Projection settings"]) {
        advance(wizard);
        expect(within(wizard).getByRole("group", { name })).toBeTruthy();
      }
      action(wizard, "Finish");
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Setup wizard" })).toBeNull());
      const loaded = await provider.load();
      expect(loaded.kind).toBe("loaded");
      if (loaded.kind !== "loaded") return;
      const { incomes, benefitEstimates } = loaded.workspace.plan;
      const cpp = incomes.find(({ kind }) => kind === "cpp");
      const oas = incomes.find(({ kind }) => kind === "oas");
      expect(incomes).toHaveLength(2);
      expect(cpp).toMatchObject({ startAge: 65 });
      expect(oas).toMatchObject({ startAge: 65 });
      expect(oas?.annualAmount).toBeGreaterThan(0);
      expect(benefitEstimates?.cpp?.incomeId).toBe(cpp?.id);
      expect(benefitEstimates?.oas?.incomeId).toBe(oas?.id);
    });

    it("applies to the wizard's draft, not the saved workspace, so Cancel leaves the plan unchanged", async () => {
      const provider = createMemoryStorageProvider();
      const saved = makeSampleWorkspace();
      await provider.save(saved);
      render(<App storageProvider={provider} />);
      fireEvent.click(await screen.findByRole("button", { name: "Run setup wizard" }));
      const wizard = await findWizard();
      for (let i = 0; i < 4; i += 1) advance(wizard);
      const income = step(wizard, "Income");
      action(wizard, "Add another income source");
      fireEvent.change(income.getByLabelText("What kind of income is it?"), { target: { value: "oas" } });
      click(wizard, "Estimate it step by step");
      const dialog = await estimator();
      toReview(dialog);
      click(dialog, "Apply to my plan");
      expect(screen.getByRole("dialog", { name: "Setup wizard" })).toBeTruthy();
      action(wizard, "Cancel");
      const loaded = await provider.load();
      expect(loaded.kind === "loaded" && loaded.workspace.plan).toEqual(saved.plan);
    });

    it("closes only the estimator on Escape and keeps the wizard and its entry", async () => {
      const { provider, wizard, income } = await addCpp();
      fireEvent.change(income.getByLabelText("How much do you receive in a year?"), { target: { value: "12000" } });
      const opener = within(wizard).getByRole("button", { name: "Estimate it step by step" });
      opener.focus();
      fireEvent.click(opener);
      const dialog = await estimator();
      fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
      fireEvent.keyDown(dialog, { key: "Escape" });
      fireEvent(dialog, new Event("cancel", { cancelable: true }));
      expect(screen.queryByRole("dialog", ESTIMATOR)).toBeNull();
      expect(screen.getByRole("dialog", { name: "Setup wizard" })).toBeTruthy();
      expect(document.activeElement).toBe(opener);
      expect(income.getByLabelText<HTMLInputElement>("How much do you receive in a year?").value).toBe("12000");
      expect((await provider.load()).kind).toBe("fresh");
      fireEvent.keyDown(wizard, { key: "Escape" });
      expect(screen.queryByRole("dialog", { name: "Setup wizard" })).toBeNull();
    });

    it("keeps Tab inside the estimator without moving the wizard's focus", async () => {
      const { wizard } = await addCpp();
      click(wizard, "Estimate it step by step");
      const dialog = await estimator();
      const last = within(dialog).getByRole("button", { name: "Next" });
      last.focus();
      const event = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
      last.dispatchEvent(event);
      expect(dialog.contains(document.activeElement)).toBe(true);
      expect(wizard.contains(document.activeElement)).toBe(false);
    });
  });
});
