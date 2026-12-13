import type { AccountPlan, AccountType, SavingsPolicyStep, SavingsTarget } from "@retire-plan/engine";
import { AddMenu, addMenuOptions } from "../../../components/AddMenu";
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
  optionalNumber,
  optionalInteger,
  makeId,
  ErrorList,
  ApplyNotice,
} from "../fields";

export const SAVINGS_TARGET_LABELS: Record<SavingsTarget, string> = {
  tfsa: "TFSA",
  "rrsp-match": "RRSP (employer match)",
  rrsp: "RRSP",
  nonreg: "Non-registered",
  cash: "Cash accounts",
  "mortgage-prepay": "Mortgage prepayment",
};
const savingsOptions = addMenuOptions(SAVINGS_TARGET_LABELS);

const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  tfsa: "TFSA",
  rrsp: "RRSP",
  nonreg: "non-registered",
  cash: "cash",
};

/** The account type a savings target deposits into; mortgage prepayment has none. */
export function savingsAccountType(target: SavingsTarget): AccountType | undefined {
  if (target === "mortgage-prepay") return undefined;
  return target === "rrsp-match" ? "rrsp" : target;
}

function accountLabel(account: AccountPlan, accounts: AccountPlan[]): string {
  const sameType = accounts.filter((candidate) => candidate.type === account.type);
  return account.name || `${ACCOUNT_TYPE_LABELS[account.type]} account ${sameType.indexOf(account) + 1}`;
}

/** Summary text for where a step deposits. */
export function savingsDestinationLabel(step: SavingsPolicyStep, accounts: AccountPlan[]): string | undefined {
  const type = savingsAccountType(step.target);
  if (!type) return undefined;
  if (step.accountId === undefined) return `All ${ACCOUNT_TYPE_LABELS[type]} accounts`;
  const matches = accounts.filter((account) => account.id === step.accountId);
  return matches.length === 1 && matches[0]!.type === type
    ? accountLabel(matches[0]!, accounts)
    : "Unavailable account";
}
export interface SavingsDraft {
  id: string;
  priority: string;
  target: SavingsTarget;
  perYearCap: string;
  untilAge: string;
  matchRate: string;
  /** "" spreads across every account of the target's type. */
  accountId: string;
}
export function savingsDraft(step: SavingsPolicyStep): SavingsDraft {
  return {
    id: step.id,
    priority: String(step.priority),
    target: step.target,
    perYearCap: step.perYearCap === undefined ? "" : String(step.perYearCap),
    untilAge: step.untilAge === undefined ? "" : String(step.untilAge),
    matchRate: step.matchRate === undefined ? "5" : String(step.matchRate * 100),
    accountId: step.accountId ?? "",
  };
}
export function newSavingsDraft(priority: number, target: SavingsTarget = "tfsa"): SavingsDraft {
  return {
    id: makeId("saving"),
    priority: String(priority),
    target,
    perYearCap: "",
    untilAge: "",
    matchRate: "5",
    accountId: "",
  };
}
export function readSavingsDraft(draft: SavingsDraft): { errors: string[]; item: SavingsPolicyStep } {
  const errors: string[] = [];
  const priority = requiredNumber(draft.priority, "Priority", errors, 1);
  const perYearCap = optionalNumber(draft.perYearCap, "Annual cap", errors, 0);
  const untilAge = optionalInteger(draft.untilAge, "Until age", errors, 1);
  const matchRate =
    draft.target === "rrsp-match" ? requiredNumber(draft.matchRate, "Employer match (%)", errors, 0) / 100 : undefined;
  if (matchRate !== undefined && matchRate > 1) errors.push("Employer match must be between 0% and 100%.");
  return {
    errors,
    item: {
      id: draft.id,
      priority,
      target: draft.target,
      perYearCap,
      untilAge,
      matchRate,
      // Always carry the key so choosing "All accounts" removes a stored destination on merge.
      accountId: savingsAccountType(draft.target) && draft.accountId !== "" ? draft.accountId : undefined,
    },
  };
}
export function SavingsForm({
  step,
  onApply,
  onRemove,
  onClose,
}: {
  step: SavingsPolicyStep;
  onApply: (item: SavingsPolicyStep) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const { draft, change, errors, hasInvalidEdits } = useAutoApplyForm(step, savingsDraft, readSavingsDraft, onApply);
  const { workspace } = useWorkspace();
  const accounts = workspace.plan.accounts;
  const accountType = savingsAccountType(draft.target);
  const destinations = accountType ? accounts.filter((account) => account.type === accountType) : [];
  const missing = draft.accountId !== "" && !destinations.some((account) => account.id === draft.accountId);
  return (
    <ItemForm
      title={`Priority ${draft.priority}`}
      errors={errors}
      hasInvalidEdits={hasInvalidEdits}
      onRemove={onRemove}
      onClose={onClose}
    >
      <TextInput
        label="Priority"
        help="Lower numbers receive surplus first."
        value={draft.priority}
        min="1"
        onChange={(priority) => change({ priority })}
      />
      <SelectField
        label="Savings target"
        help="Choose where to send available surplus."
        value={draft.target}
        choices={
          step.target === "rrsp-match"
            ? ["rrsp-match", "tfsa", "rrsp", "nonreg", "cash", "mortgage-prepay"]
            : ["tfsa", "rrsp", "nonreg", "cash", "mortgage-prepay"]
        }
        labels={SAVINGS_TARGET_LABELS}
        onChange={(target) => change({ target, accountId: "" })}
      />
      {accountType && (
        <SelectField
          label="Destination account"
          help={`Send this step to one ${ACCOUNT_TYPE_LABELS[accountType]} account, or spread it across all of them by balance.`}
          value={draft.accountId}
          choices={["", ...(missing ? [draft.accountId] : []), ...destinations.map((account) => account.id)]}
          labels={Object.fromEntries([
            ["", `All ${ACCOUNT_TYPE_LABELS[accountType]} accounts`],
            ...destinations.map((account) => [account.id, accountLabel(account, accounts)]),
            ...(missing ? [[draft.accountId, "Unavailable account"]] : []),
          ])}
          onChange={(accountId) => change({ accountId })}
        />
      )}
      <TextInput
        label="Annual cap ($)"
        help="Maximum CAD directed here each year. Blank means no additional cap."
        value={draft.perYearCap}
        min="0"
        optional
        onChange={(perYearCap) => change({ perYearCap })}
      />
      <TextInput
        label="Active through age"
        help="Last age this savings rule applies. Blank keeps it active through the projection."
        value={draft.untilAge}
        min="1"
        step="1"
        optional
        onChange={(untilAge) => change({ untilAge })}
      />
      {draft.target === "rrsp-match" && (
        <>
          <TextInput
            label="Employer match (%)"
            help="Legacy company match as a share of the personal contribution."
            value={draft.matchRate}
            min="0"
            onChange={(matchRate) => change({ matchRate })}
          />
          <p className="plan-help">
            This saved legacy match uses personal surplus deposits and available RRSP room. In years with a company
            deposit from an employment RRSP setup, this step makes personal deposits only. Move the match to the
            appropriate employment income to model it there.
          </p>
        </>
      )}
    </ItemForm>
  );
}

export function SavingsSummary({ step, onEdit }: { step: SavingsPolicyStep; onEdit: () => void }) {
  const { workspace } = useWorkspace();
  const destination = savingsDestinationLabel(step, workspace.plan.accounts);
  const details: [string, string][] = [
    ["Priority", String(step.priority)],
    ...(destination ? [["Destination", destination] as [string, string]] : []),
    ["Active through age", step.untilAge === undefined ? "No age limit" : String(step.untilAge)],
  ];
  if (step.target === "rrsp-match")
    details.push([
      "Employer match",
      step.matchRate === undefined ? "Not set (defaults to 0%)" : fmtPercent(step.matchRate),
    ]);
  return (
    <ReadOnlyItemCard
      title={`Savings step ${step.priority}`}
      badge={SAVINGS_TARGET_LABELS[step.target]}
      primaryLabel="Annual cap"
      primaryValue={step.perYearCap === undefined ? "No cap" : fmtMoney(step.perYearCap)}
      details={details}
      onEdit={onEdit}
    />
  );
}

export function SavingsEditor() {
  const { workspace, dispatch } = useWorkspace();
  const items = workspace.plan.savingsPolicy;
  const roomLimit = useAutoApplyForm(
    workspace.plan,
    (stored) => ({ value: String(stored.rrspDeductionLimit ?? 0) }),
    (draft) => {
      const errors: string[] = [];
      const value = requiredNumber(draft.value, "RRSP deduction limit", errors, 0);
      return { errors, item: { ...workspace.plan, rrspDeductionLimit: value } };
    },
    (plan) => dispatch({ type: "plan/setRrspDeductionLimit", value: plan.rrspDeductionLimit ?? 0 }),
  );
  return (
    <>
      <section className="panel" aria-labelledby="rrsp-room-heading">
        <header className="section-heading">
          <div>
            <h2 id="rrsp-room-heading">RRSP contribution room</h2>
            <p>Set the room available at the start of your first projection year.</p>
          </div>
        </header>
        <div className="plan-fields">
          <TextInput
            label="Opening RRSP deduction limit ($)"
            value={roomLimit.draft.value}
            min="0"
            onChange={(value) => roomLimit.change({ value })}
          />
          <p className="plan-help">
            Enter the “RRSP deduction limit” from your latest CRA Notice of Assessment. It includes unused room carried
            forward. Leave it at $0 if you have no room available. While it is $0, RRSP savings steps and employment
            RRSP deposits land nothing in the first year, and the full-RRSP refund is $0.
          </p>
          <ErrorList errors={roomLimit.errors} />
          <ApplyNotice errors={roomLimit.errors} />
        </div>
      </section>
      <CollectionEditor
        panel
        section="savingsPolicy"
        items={items}
        readDraft={readSavingsDraft}
        renderHeading={(add) => (
          <div className="section-heading">
            <div>
              <h2>Savings policy</h2>
              <p>Order savings steps by priority. A TFSA/RRSP contribution uses available room.</p>
            </div>
            <AddMenu
              label="Add savings step"
              options={savingsOptions}
              onSelect={(target) => add(newSavingsDraft(items.length + 1, target))}
            />
          </div>
        )}
        renderForm={(item, handlers) => <SavingsForm step={item} {...handlers} />}
        renderSummary={(item, onEdit) => <SavingsSummary step={item} onEdit={onEdit} />}
        empty={
          <p className="empty-state">
            No savings steps yet. Unallocated surplus goes to non-registered savings when available.
          </p>
        }
      />
    </>
  );
}
