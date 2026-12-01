import { useState } from "react";
import { useWorkspace } from "../../store/api";
import { SetupStepContext } from "./fields";
import { ProfileEditor } from "./sections/profile";
import { AccountsEditor } from "./sections/accounts";
import { AssetsEditor } from "./sections/assets";
import { DebtsEditor } from "./sections/debts";
import { IncomesEditor } from "./sections/incomes";
import { ExpensesEditor } from "./sections/expenses";
import { SavingsEditor } from "./sections/savings";
import "./planView.css";

type Tab = "Profile" | "Accounts" | "Assets & debts" | "Income" | "Expenses" | "Savings";
const TABS: Tab[] = ["Profile", "Accounts", "Assets & debts", "Income", "Expenses", "Savings"];

const setupEditors = {
  Accounts: AccountsEditor,
  Assets: () => (
    <section className="plan-panel">
      <AssetsEditor />
    </section>
  ),
  Debts: () => (
    <section className="plan-panel">
      <DebtsEditor />
    </section>
  ),
  Income: IncomesEditor,
  Expenses: ExpensesEditor,
  Savings: SavingsEditor,
};

export function SetupPlanEditor({ step }: { step: keyof typeof setupEditors }) {
  const Editor = setupEditors[step];
  return (
    <SetupStepContext.Provider value={true}>
      <Editor />
    </SetupStepContext.Provider>
  );
}

/** Full plan editor; mounted by the app shell at the Plan route. */
export function PlanView() {
  const [activeTab, setActiveTab] = useState<Tab>("Profile");
  const { baseScenario } = useWorkspace();
  const withdrawalMode =
    baseScenario.withdrawalStrategy === "tax-minimizing" ? "Tax-minimizing planning" : "Manual account order";
  return (
    <div className="plan-view">
      <div className="plan-view-header">
        <div>
          <span className="eyebrow">YOUR FINANCIAL PICTURE</span>
          <h1>Plan</h1>
          <p className="plan-help">Edit your starting profile, accounts, income, spending, and savings rules.</p>
          <p className="plan-help">
            Base withdrawal strategy <strong>{withdrawalMode}</strong>
          </p>
        </div>
      </div>
      <div className="plan-tabs" role="tablist" aria-label="Plan sections">
        {TABS.map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            id={`plan-tab-${tab.replaceAll(" ", "-").toLowerCase()}`}
            aria-selected={activeTab === tab}
            aria-controls="plan-tabpanel"
            onClick={() => setActiveTab(tab)}
          >
            {tab}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id="plan-tabpanel"
        aria-labelledby={`plan-tab-${activeTab.replaceAll(" ", "-").toLowerCase()}`}
      >
        {activeTab === "Profile" && <ProfileEditor />}
        {activeTab === "Accounts" && <AccountsEditor />}
        {activeTab === "Assets & debts" && (
          <section className="plan-panel">
            <AssetsEditor />
            <DebtsEditor subsection />
          </section>
        )}
        {activeTab === "Income" && <IncomesEditor />}
        {activeTab === "Expenses" && <ExpensesEditor />}
        {activeTab === "Savings" && <SavingsEditor />}
      </div>
    </div>
  );
}
