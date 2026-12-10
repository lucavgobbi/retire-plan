import type { ExpensePlan } from "@retire-plan/engine";
import { AddMenu } from "../../../components/AddMenu";
import { useWorkspace } from "../../../store/api";
import { fmtMoney, fmtPercent } from "../../projection/fmt";
import { CollectionEditor } from "../CollectionEditor";
import {
  TextInput,
  TextField,
  ItemForm,
  ReadOnlyItemCard,
  useAutoApplyForm,
  requiredNumber,
  requiredInteger,
  optionalInteger,
  makeId,
} from "../fields";

export interface ExpenseDraft {
  id: string;
  name: string;
  annualAmount: string;
  startAge: string;
  endAge: string;
  inflationRate: string;
}
export function expenseDraft(expense: ExpensePlan): ExpenseDraft {
  return {
    id: expense.id,
    name: expense.name ?? "",
    annualAmount: String(expense.annualAmount),
    startAge: String(expense.startAge),
    endAge: expense.endAge === undefined ? "" : String(expense.endAge),
    inflationRate: String(expense.inflationRate * 100),
  };
}
export function newExpenseDraft(currentAge: number): ExpenseDraft {
  return {
    id: makeId("expense"),
    name: "",
    annualAmount: "0",
    startAge: String(currentAge),
    endAge: "",
    inflationRate: "2",
  };
}
export function readExpenseDraft(draft: ExpenseDraft): { errors: string[]; item: ExpensePlan } {
  const errors: string[] = [];
  // Name is optional: a blank name is simply not stored.
  const annualAmount = requiredNumber(draft.annualAmount, "Annual amount", errors, 0);
  const startAge = requiredInteger(draft.startAge, "Start age", errors, 1);
  const endAge = optionalInteger(draft.endAge, "End age", errors, 1);
  const inflationRate = requiredNumber(draft.inflationRate, "Annual inflation (%)", errors, -100) / 100;
  if (endAge !== undefined && endAge < startAge) errors.push("End age must be on or after start age.");
  return {
    errors,
    item: {
      id: draft.id,
      name: draft.name.trim() === "" ? undefined : draft.name.trim(),
      annualAmount,
      startAge,
      endAge,
      inflationRate,
    },
  };
}
export function ExpenseForm({
  expense,
  onApply,
  onRemove,
  onClose,
}: {
  expense: ExpensePlan;
  onApply: (item: ExpensePlan) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const { draft, change, errors, hasInvalidEdits } = useAutoApplyForm(expense, expenseDraft, readExpenseDraft, onApply);
  return (
    <ItemForm
      title={draft.name || "Expense"}
      errors={errors}
      hasInvalidEdits={hasInvalidEdits}
      onRemove={onRemove}
      onClose={onClose}
    >
      <TextField label="Name" value={draft.name} onChange={(name) => change({ name })} optional />
      <TextInput
        label="Annual amount ($)"
        help="Enter the full-year spending in CAD at the starting age."
        value={draft.annualAmount}
        min="0"
        onChange={(annualAmount) => change({ annualAmount })}
      />
      <TextInput
        label="Start age"
        help="Your age in the first year this amount applies."
        value={draft.startAge}
        min="1"
        step="1"
        onChange={(startAge) => change({ startAge })}
      />
      <TextInput
        label="End age"
        help="Your age in the last year this amount applies. Blank continues through the projection."
        value={draft.endAge}
        min="1"
        step="1"
        optional
        onChange={(endAge) => change({ endAge })}
      />
      <TextInput
        label="Annual inflation (%)"
        help="Annual change in this expense after its first year."
        value={draft.inflationRate}
        onChange={(inflationRate) => change({ inflationRate })}
      />
    </ItemForm>
  );
}

export function ExpenseSummary({ expense, onEdit }: { expense: ExpensePlan; onEdit: () => void }) {
  return (
    <ReadOnlyItemCard
      title={expense.name || "Expense"}
      badge="Spending"
      primaryLabel="Annual amount"
      primaryValue={fmtMoney(expense.annualAmount)}
      details={[
        ["Active ages", `${expense.startAge}–${expense.endAge ?? "ongoing"}`],
        ["Annual inflation", fmtPercent(expense.inflationRate)],
      ]}
      onEdit={onEdit}
    />
  );
}

export function ExpensesEditor() {
  const { workspace } = useWorkspace();
  return (
    <CollectionEditor
      panel
      section="expenses"
      items={workspace.plan.expenses}
      readDraft={readExpenseDraft}
      renderHeading={(add) => (
        <div className="section-heading">
          <div>
            <h2>Expenses</h2>
            <p>Annual spending, active years, and the inflation rate.</p>
          </div>
          <AddMenu label="Add expense" onAdd={() => add(newExpenseDraft(workspace.plan.profile.currentAge))} />
        </div>
      )}
      renderForm={(item, handlers) => <ExpenseForm expense={item} {...handlers} />}
      renderSummary={(item, onEdit) => <ExpenseSummary expense={item} onEdit={onEdit} />}
      empty={<p className="empty-state">No expenses yet.</p>}
    />
  );
}
