import { useRef, useState } from "react";
import type { AssetPlan } from "@retire-plan/engine";
import { AddMenu } from "../../components/AddMenu";
import { ViewHeader } from "../../components/ViewHeader";
import { useWorkspace } from "../../store/api";
import { SetupStepContext } from "./fields";
import { ProfileEditor } from "./sections/profile";
import { AccountsEditor } from "./sections/accounts";
import { AssetsEditor, assetOptions, newAssetDraft, type AssetDraft } from "./sections/assets";
import { DebtsEditor, newDebtDraft, type DebtDraft } from "./sections/debts";
import { IncomesEditor } from "./sections/incomes";
import { ExpensesEditor } from "./sections/expenses";
import { SavingsEditor } from "./sections/savings";
import "./planView.css";

type Tab = "Profile" | "Accounts" | "Assets & debts" | "Income" | "Expenses" | "Savings";
const TABS: Tab[] = ["Profile", "Accounts", "Assets & debts", "Income", "Expenses", "Savings"];

const setupEditors = {
  Accounts: AccountsEditor,
  Assets: () => (
    <section className="panel">
      <AssetsEditor />
    </section>
  ),
  Debts: () => (
    <section className="panel">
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

function AssetsAndDebtsEditor() {
  const { workspace } = useWorkspace();
  const addAsset = useRef<((draft: AssetDraft) => void) | null>(null);
  const addDebt = useRef<((draft: DebtDraft) => void) | null>(null);
  return (
    <section className="panel" data-inline-edit-collection>
      <div className="section-heading">
        <h2>Assets &amp; debts</h2>
        <AddMenu<AssetPlan["kind"] | "mortgage">
          label="Add asset or mortgage"
          options={[
            ...assetOptions,
            { value: "mortgage", label: "Mortgage", disabled: workspace.plan.debts.length > 0 },
          ]}
          onSelect={(kind) => {
            if (kind === "mortgage") addDebt.current?.(newDebtDraft());
            else addAsset.current?.(newAssetDraft(kind));
          }}
        />
      </div>
      <AssetsEditor addRef={addAsset} />
      <DebtsEditor addRef={addDebt} />
    </section>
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
      <ViewHeader
        eyebrow="YOUR FINANCIAL PICTURE"
        title="Plan"
        description="Edit your starting profile, accounts, income, spending, and savings rules."
        meta={
          <>
            Base withdrawal strategy <strong>{withdrawalMode}</strong>
          </>
        }
      />
      <div className="view-tabs" role="tablist" aria-label="Plan sections">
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
        {activeTab === "Assets & debts" && <AssetsAndDebtsEditor />}
        {activeTab === "Income" && <IncomesEditor />}
        {activeTab === "Expenses" && <ExpensesEditor />}
        {activeTab === "Savings" && <SavingsEditor />}
      </div>
    </div>
  );
}
