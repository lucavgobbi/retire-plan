import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { createDefaultPlan, DEFAULT_SCENARIO_BASE } from "../../../domain/defaults";
import { runDeterministic } from "../../../domain/run";
import { CashflowSankey } from "./CashflowSankey";

const groupedView = { showAccounts: false, onShowAccountsChange: vi.fn() };

function breakdownTotal(heading: string) {
  const section = screen.getByRole("heading", { name: heading }).parentElement!;
  return within(section).getByText("Total").nextElementSibling?.textContent;
}

function testRun(withMatch = false) {
  const plan = createDefaultPlan();
  plan.profile = { birthYear: 1981, currentAge: 45, endAge: 47, province: "ON" };
  plan.incomes = [{ id: "employment", kind: "employment", annualAmount: 10_000, startAge: 45, raiseRate: 0 }];
  plan.expenses = [{ id: "living", annualAmount: 4_000, startAge: 45, inflationRate: 0 }];
  plan.savingsPolicy = [];
  if (withMatch) {
    plan.rrspDeductionLimit = 1_000;
    plan.accounts = [{ id: "rrsp", type: "rrsp", balance: 0, assetMix: { equity: 0, bond: 0, cash: 1 } }];
    plan.savingsPolicy = [{ id: "match", target: "rrsp-match", priority: 1, perYearCap: 500, matchRate: 0.5 }];
  }
  return runDeterministic(plan, { ...DEFAULT_SCENARIO_BASE, id: "test", name: "Test", simMode: "deterministic" });
}

describe("CashflowSankey", () => {
  it("switches the diagram and its open breakdown between categories and every named flow", () => {
    const plan = createDefaultPlan();
    plan.profile = { birthYear: 1981, currentAge: 45, endAge: 46, province: "ON" };
    plan.rrspDeductionLimit = 5_000;
    plan.incomes = [
      { id: "job", name: "Library", kind: "employment", annualAmount: 1_000, startAge: 45, raiseRate: 0 },
    ];
    const expenseNames = [
      "Rent",
      "Groceries",
      "Internet",
      "Power",
      "Phone",
      "Transit",
      "Books",
      "Supplemental health insurance and long-term disability premiums",
    ];
    plan.expenses = [...expenseNames, "Zero planned expense"].map((name, index) => ({
      id: `expense-${index}`,
      name,
      annualAmount: index < expenseNames.length ? index + 1 : 0,
      startAge: 45,
      inflationRate: 0,
    }));
    plan.savingsPolicy = [];
    const { years } = runDeterministic(plan, {
      ...DEFAULT_SCENARIO_BASE,
      id: "test",
      name: "Test",
      simMode: "deterministic",
    });
    const onRangeChange = vi.fn();
    function ControlledDiagram() {
      const [showAccounts, setShowAccounts] = useState(false);
      return (
        <CashflowSankey
          years={years}
          birthYear={1981}
          range={{ startYear: 2026, endYear: 2026 }}
          onRangeChange={onRangeChange}
          showAccounts={showAccounts}
          onShowAccountsChange={setShowAccounts}
        />
      );
    }
    render(<ControlledDiagram />);
    const checkbox = screen.getByRole<HTMLInputElement>("checkbox", { name: "Show accounts" });
    const breakdown = screen.getByText("Cashflow breakdown").closest("details")!;
    const categoryDiagram = screen.getByRole("group", { name: "Cashflow Sankey diagram" });
    fireEvent.click(screen.getByText("Cashflow breakdown"));
    expect(checkbox.checked).toBe(false);
    const modeledExpenses = within(categoryDiagram).getByRole("button", { name: /to Modeled expenses/ });
    expect(within(modeledExpenses).getByText("$36.00")).toBeTruthy();
    expect(within(breakdown).getByText("Modeled expenses")).toBeTruthy();
    const periodTotal = screen.getByRole("status").textContent;

    fireEvent.click(checkbox);
    const namedDiagram = screen.getByRole("group", { name: "Cashflow Sankey diagram" });
    expect(breakdown.open).toBe(true);
    for (const [index, name] of expenseNames.entries()) {
      const flow = within(namedDiagram).getByRole("button", { name: new RegExp(`to ${name},`) });
      expect(within(flow).getByText(`$${index + 1}.00`)).toBeTruthy();
      expect(within(breakdown).getByText(name)).toBeTruthy();
    }
    expect(within(namedDiagram).getByRole("button", { name: /Library to/ })).toBeTruthy();
    expect(within(breakdown).getByText("Library")).toBeTruthy();
    expect(within(breakdown).getByText("Zero planned expense").nextElementSibling?.textContent).toBe("$0.00");
    expect(within(namedDiagram).queryByRole("button", { name: /Other uses|Zero planned expense/ })).toBeNull();
    expect(screen.getByRole("status").textContent).toBe(periodTotal);
    expect(onRangeChange).not.toHaveBeenCalled();

    fireEvent.click(checkbox);
    expect(within(breakdown).getByText("Modeled expenses")).toBeTruthy();
    expect(within(breakdown).queryByText("Rent")).toBeNull();
  });

  it("retains category flows and explains how to get names when a saved run lacks the capture", () => {
    const { years } = testRun();
    const legacy = years.map(({ accountBreakdown, incomeBreakdown, assetBreakdown, ...row }) => row);
    render(
      <CashflowSankey
        years={legacy}
        birthYear={1981}
        range={{ startYear: 2026, endYear: 2026 }}
        onRangeChange={vi.fn()}
        showAccounts
        onShowAccountsChange={vi.fn()}
      />,
    );
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "Show accounts" }).checked).toBe(true);
    expect(screen.getByText(/Run the projection again to show named flows/)).toBeTruthy();
    const employment = screen.getByRole("button", { name: /Employment to Cashflow pool/ });
    expect(within(employment).getByText("$10,000.00")).toBeTruthy();
  });

  it("offers inclusive calendar years, prevents crossed ranges and reports the valid changes", () => {
    const { years } = testRun();
    const onRangeChange = vi.fn();
    const { rerender } = render(
      <CashflowSankey
        years={years}
        birthYear={1981}
        range={{ startYear: 2026, endYear: 2028 }}
        onRangeChange={onRangeChange}
        {...groupedView}
      />,
    );
    expect(screen.getByText("2026–2028 · CAD")).toBeTruthy();
    fireEvent.click(screen.getByText("Cashflow breakdown"));
    expect(breakdownTotal("Sources")).toBe("$30,000.00");
    expect(within(screen.getByRole("button", { name: /^Employment to/ })).getByText("$30,000.00")).toBeTruthy();
    fireEvent.change(screen.getByRole("slider", { name: "End year" }), { target: { value: "1" } });
    expect(onRangeChange).toHaveBeenCalledWith({ startYear: 2026, endYear: 2027 });
    rerender(
      <CashflowSankey
        years={years}
        birthYear={1981}
        range={{ startYear: 2027, endYear: 2027 }}
        onRangeChange={onRangeChange}
        {...groupedView}
      />,
    );
    expect(screen.getByText("2027 · CAD")).toBeTruthy();
    expect(within(screen.getByRole("button", { name: /^Employment to/ })).getByText("$10,000.00")).toBeTruthy();
    const start = screen.getByRole<HTMLInputElement>("slider", { name: "Beginning year" });
    const end = screen.getByRole<HTMLInputElement>("slider", { name: "End year" });
    // Both knobs span the full range; changes are clamped so start never passes end.
    expect(start.max).toBe("2");
    expect(start.getAttribute("aria-valuetext")).toBe("2027");
    expect(end.min).toBe("0");
    expect(end.getAttribute("aria-valuetext")).toBe("2027");
  });

  it("exposes the same source, destination and amount by mouse, keyboard and tap", () => {
    const { years } = testRun();
    render(
      <CashflowSankey
        years={years}
        birthYear={1981}
        range={{ startYear: 2026, endYear: 2026 }}
        onRangeChange={vi.fn()}
        {...groupedView}
      />,
    );
    const link = screen.getByRole("button", { name: "Employment to Cashflow pool, $10,000.00" });
    const status = screen.getByRole("status");
    fireEvent.pointerEnter(link, { pointerType: "mouse" });
    expect(status.textContent).toContain("Employment → Cashflow pool$10,000.00");
    fireEvent.pointerLeave(link, { pointerType: "mouse" });
    expect(status.textContent).toContain("Period flow");
    fireEvent.focus(link);
    expect(status.textContent).toContain("Employment → Cashflow pool$10,000.00");
    fireEvent.keyDown(link, { key: "Enter" });
    expect(link.getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(link, { key: "Escape" });
    expect(status.textContent).toContain("Period flow");
    fireEvent.pointerDown(link, { pointerType: "touch" });
    fireEvent.pointerUp(link, { pointerType: "touch" });
    fireEvent.click(link);
    expect(status.textContent).toContain("Employment → Cashflow pool$10,000.00");
  });

  it("shows employer match as a direct transfer apart from the employee RRSP contribution", () => {
    const { years } = testRun(true);
    render(
      <CashflowSankey
        years={years}
        birthYear={1981}
        range={{ startYear: 2026, endYear: 2026 }}
        onRangeChange={vi.fn()}
        {...groupedView}
      />,
    );
    const directTransfer = screen.getByText("Direct transfer outside the cashflow pool").closest("p");
    expect(directTransfer?.textContent).toContain("Employer match → RRSP");
    expect(directTransfer?.textContent).toContain("Direct transfer outside the cashflow pool");
    expect(directTransfer?.textContent).toContain("$250.00");
    expect(screen.getByRole("button", { name: "Cashflow pool to RRSP contributions, $500.00" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /employer match/i })).toBeNull();
  });

  it("shows named personal employment deposits and direct company transfers from a projection", () => {
    const plan = createDefaultPlan();
    plan.profile = { birthYear: 1981, currentAge: 45, endAge: 46, province: "ON" };
    plan.rrspDeductionLimit = 5_000;
    plan.accounts = ["Broker RRSP", "Group RRSP"].map((name) => ({
      id: name,
      name,
      type: "rrsp",
      balance: 0,
      assetMix: { equity: 0, bond: 0, cash: 1 },
    }));
    plan.incomes = [
      {
        id: "job",
        kind: "employment",
        annualAmount: 10_000,
        startAge: 45,
        raiseRate: 0,
        employmentContribution: {
          accountId: "Group RRSP",
          personal: { mode: "fixed", value: 500.09 },
          company: { mode: "match", value: 1 },
        },
      },
      {
        id: "other",
        kind: "employment",
        annualAmount: 10_000,
        startAge: 45,
        raiseRate: 0,
        employmentContribution: {
          accountId: "Broker RRSP",
          personal: { mode: "fixed", value: 125.17 },
          company: { mode: "fixed", value: 300.11 },
        },
      },
    ];
    plan.expenses = [{ id: "living", annualAmount: 22_000, startAge: 45, inflationRate: 0 }];
    const { years } = runDeterministic(plan, {
      ...DEFAULT_SCENARIO_BASE,
      id: "test",
      name: "Test",
      simMode: "deterministic",
    });
    render(
      <CashflowSankey
        years={years}
        birthYear={1981}
        range={{ startYear: 2026, endYear: 2026 }}
        onRangeChange={vi.fn()}
        onShowAccountsChange={vi.fn()}
        showAccounts
      />,
    );
    const summary = screen.getByText("Cashflow breakdown");
    fireEvent.click(summary);
    const breakdown = within(summary.closest("details")!);
    expect(breakdown.getByText("Company RRSP contribution → Broker RRSP").nextElementSibling?.textContent).toBe(
      "$300.11",
    );
    expect(breakdown.getByText("Employer match → Group RRSP").nextElementSibling?.textContent).toBe("$500.09");
    for (const [account, amount] of [
      ["Group RRSP", "$500.09"],
      ["Broker RRSP", "$125.17"],
    ] as const) {
      const deposit = screen.getByRole("button", {
        name: `Cashflow pool to Personal employment deposit → ${account}, ${amount}`,
      });
      expect(within(deposit).getByText(amount)).toBeTruthy();
    }
    expect(breakdownTotal("Direct transfers outside the cashflow pool")).toBe("$800.20");
    expect(breakdownTotal("Sources")).toBe("$20,000.00");
    expect(breakdownTotal("Uses")).toBe("$20,000.00");
    expect(screen.queryByRole("button", { name: /Other income to Cashflow pool/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Employer match|Company RRSP contribution/ })).toBeNull();
    expect(screen.queryByText(/Unreconciled differences/)).toBeNull();
  });

  it("totals direct asset sales and the receiving accounts in their own sections", () => {
    const plan = createDefaultPlan();
    plan.profile = { birthYear: 1981, currentAge: 45, endAge: 46, province: "ON" };
    plan.accounts = [
      { id: "nonreg", name: "Brokerage", type: "nonreg", balance: 0, assetMix: { equity: 0, bond: 0, cash: 1 } },
    ];
    plan.assets = [100.13, 200.25].map((value, index) => ({
      id: `asset-${index}`,
      name: `Asset ${index + 1}`,
      kind: "other",
      value,
      appreciationRate: 0,
      sellEvent: { age: 45, costsPct: 0 },
    }));
    const { years } = runDeterministic(plan, {
      ...DEFAULT_SCENARIO_BASE,
      id: "test",
      name: "Test",
      simMode: "deterministic",
    });
    render(
      <CashflowSankey
        years={years}
        birthYear={1981}
        range={{ startYear: 2026, endYear: 2026 }}
        onRangeChange={vi.fn()}
        showAccounts
        onShowAccountsChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText("Cashflow breakdown"));
    expect(breakdownTotal("Asset sales routed outside the pool")).toBe("$300.38");
    expect(breakdownTotal("Accounts credited with asset sales")).toBe("$300.38");
    expect(screen.getByText("Brokerage").nextElementSibling?.textContent).toBe("$300.38");
    expect(screen.queryByRole("group", { name: "Cashflow Sankey diagram" })).toBeNull();
  });

  it("keeps a match-only breakdown available and names the recipient when checked", () => {
    const base = testRun(true).years[0]!;
    const account = base.accountBreakdown![0]!;
    const match = account.employerRrspMatch!;
    const years = [
      {
        ...base,
        income: { ...base.income, employment: 0 },
        incomeBreakdown: [],
        expenses: 0,
        expenseBreakdown: [],
        contributions: { ...base.contributions, rrsp: match },
        accountBreakdown: [{ ...account, name: "Work RRSP", contributions: match }],
        cashflow: { ...base.cashflow!, openingIdleCash: 0, closingIdleCash: 0 },
      },
    ];
    const props = {
      years,
      birthYear: 1981,
      range: { startYear: 2026, endYear: 2026 },
      onRangeChange: vi.fn(),
      onShowAccountsChange: vi.fn(),
    };
    const { rerender } = render(<CashflowSankey {...props} showAccounts={false} />);
    expect(screen.getByText(/No pooled cash movements/)).toBeTruthy();
    const summary = screen.getByText("Cashflow breakdown");
    fireEvent.click(summary);
    const breakdown = summary.closest("details")!;
    expect(breakdown.open).toBe(true);
    expect(within(breakdown).getByText("Employer match → RRSP").nextElementSibling?.textContent).toBe("$250.00");
    rerender(<CashflowSankey {...props} showAccounts />);
    expect(within(breakdown).getByText("Employer match → Work RRSP").nextElementSibling?.textContent).toBe("$250.00");
    expect(within(breakdown).getByRole("heading", { name: "Direct transfers outside the cashflow pool" })).toBeTruthy();
  });
});
