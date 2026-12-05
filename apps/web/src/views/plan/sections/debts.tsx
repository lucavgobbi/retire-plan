import type { Ref } from "react";
import type { DebtPlan } from "@retire-plan/engine";
import { AddMenu } from "../../../components/AddMenu";
import { useWorkspace } from "../../../store/api";
import { fmtMoney, fmtPercent } from "../../projection/fmt";
import { CollectionEditor } from "../CollectionEditor";
import {
  TextInput,
  SelectField,
  ItemForm,
  ReadOnlyItemCard,
  useAutoApplyForm,
  requiredNumber,
  requiredInteger,
  makeId,
} from "../fields";

export interface DebtDraft {
  id: string;
  paymentFrequency: DebtPlan["paymentFrequency"];
  rate: string;
  termYears: string;
  amortizationYears: string;
  balance: string;
  monthlyPayment: string;
}
export const FREQUENCY_LABELS: Record<NonNullable<DebtPlan["paymentFrequency"]>, string> = {
  monthly: "Monthly (12×)",
  biweekly: "Biweekly (26×)",
  weekly: "Weekly (52×)",
};
export function debtDraft(debt: DebtPlan): DebtDraft {
  return {
    id: debt.id,
    paymentFrequency: debt.paymentFrequency ?? "monthly",
    rate: String(debt.rate * 100),
    termYears: String(debt.termYears),
    amortizationYears: String(debt.amortizationYears),
    balance: String(debt.balance),
    monthlyPayment: String(debt.monthlyPayment),
  };
}
export function newDebtDraft(): DebtDraft {
  return {
    id: makeId("mortgage"),
    paymentFrequency: "monthly",
    rate: "4.5",
    termYears: "5",
    amortizationYears: "25",
    balance: "1",
    monthlyPayment: "1",
  };
}
export function readDebtDraft(draft: DebtDraft): { errors: string[]; item: DebtPlan } {
  const errors: string[] = [];
  const rate = requiredNumber(draft.rate, "Interest rate", errors, 0) / 100;
  const termYears = requiredInteger(draft.termYears, "Term", errors, 1);
  const amortizationYears = requiredInteger(draft.amortizationYears, "Amortization", errors, 1);
  const balance = requiredNumber(draft.balance, "Balance", errors, 0);
  const monthlyPayment = requiredNumber(draft.monthlyPayment, "Payment", errors, 0);
  if (balance <= 0) errors.push("Mortgage balance must be greater than $0.");
  if (monthlyPayment <= 0) errors.push("Payment must be greater than $0.");
  return {
    errors,
    item: {
      id: draft.id,
      kind: "mortgage",
      rate,
      termYears,
      amortizationYears,
      balance,
      monthlyPayment,
      paymentFrequency: draft.paymentFrequency === "monthly" ? undefined : draft.paymentFrequency,
    },
  };
}
export function DebtForm({
  debt,
  onApply,
  onRemove,
  onClose,
}: {
  debt: DebtPlan;
  onApply: (item: DebtPlan) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const { draft, change, errors, hasInvalidEdits } = useAutoApplyForm(debt, debtDraft, readDebtDraft, onApply);
  return (
    <ItemForm title="Mortgage" errors={errors} hasInvalidEdits={hasInvalidEdits} onRemove={onRemove} onClose={onClose}>
      <TextInput
        label="Annual interest rate (%)"
        help="Enter the annual mortgage rate from your agreement."
        value={draft.rate}
        min="0"
        onChange={(rate) => change({ rate })}
      />
      <TextInput
        label="Mortgage balance ($)"
        help="Enter the outstanding principal in CAD."
        value={draft.balance}
        min="0"
        onChange={(balance) => change({ balance })}
      />
      <TextInput
        label="Payment ($)"
        help="Enter the CAD amount of each payment at the selected frequency."
        value={draft.monthlyPayment}
        min="0"
        onChange={(monthlyPayment) => change({ monthlyPayment })}
      />
      <SelectField
        label="Payment frequency"
        help="Choose how often you make the payment shown above."
        value={draft.paymentFrequency ?? "monthly"}
        choices={["monthly", "biweekly", "weekly"] as const}
        labels={FREQUENCY_LABELS}
        onChange={(paymentFrequency) => change({ paymentFrequency })}
      />
      <TextInput
        label="Term (years)"
        help="Enter the mortgage term in whole years."
        value={draft.termYears}
        min="1"
        step="1"
        onChange={(termYears) => change({ termYears })}
      />
      <TextInput
        label="Amortization (years)"
        help="Enter the repayment period in whole years."
        value={draft.amortizationYears}
        min="1"
        step="1"
        onChange={(amortizationYears) => change({ amortizationYears })}
      />
    </ItemForm>
  );
}

export function DebtSummary({ debt, onEdit }: { debt: DebtPlan; onEdit: () => void }) {
  const frequency = FREQUENCY_LABELS[debt.paymentFrequency ?? "monthly"].replace(/\s+\([^)]*\)/, "");
  return (
    <ReadOnlyItemCard
      title="Mortgage"
      badge="Debt"
      primaryLabel="Balance"
      primaryValue={fmtMoney(debt.balance)}
      details={[
        ["Interest rate", fmtPercent(debt.rate)],
        ["Payment", `${fmtMoney(debt.monthlyPayment)} · ${frequency}`],
        ["Term", `${debt.termYears} years`],
        ["Amortization", `${debt.amortizationYears} years`],
      ]}
      onEdit={onEdit}
    />
  );
}

export function DebtsEditor({ addRef }: { addRef?: Ref<(draft: DebtDraft) => void> }) {
  const { workspace } = useWorkspace();
  const { debts } = workspace.plan;
  const Heading = addRef ? "h3" : "h2";
  return (
    <CollectionEditor
      section="debts"
      addRef={addRef}
      items={debts}
      readDraft={readDebtDraft}
      renderHeading={(add) => (
        <div className={addRef ? "section-heading plan-subsection" : "section-heading"}>
          <div>
            <Heading>Debts</Heading>
            <p>Mortgage rate, term, amortization, and payment.</p>
          </div>
          {!addRef && <AddMenu label="Add mortgage" onAdd={() => add(newDebtDraft())} disabled={debts.length > 0} />}
        </div>
      )}
      renderForm={(item, handlers) => <DebtForm debt={item} {...handlers} />}
      renderSummary={(item, onEdit) => <DebtSummary debt={item} onEdit={onEdit} />}
      empty={<p className="empty-state">No mortgage added.</p>}
    />
  );
}
