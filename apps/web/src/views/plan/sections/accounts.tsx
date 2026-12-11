import type { AccountPlan } from "@retire-plan/engine";
import { AddMenu, addMenuOptions } from "../../../components/AddMenu";
import { parseNumericText } from "../../../components/NumberTextInput";
import { useWorkspace } from "../../../store/api";
import { fmtMoney, fmtPercent } from "../../projection/fmt";
import { CollectionEditor } from "../CollectionEditor";
import {
  TextInput,
  TextField,
  SelectField,
  ItemForm,
  ReadOnlyItemCard,
  useAutoApplyForm,
  requiredNumber,
  requiredInteger,
  optionalNumber,
  makeId,
} from "../fields";

export interface AccountDraft {
  id: string;
  name: string;
  type: AccountPlan["type"];
  balance: string;
  bookValue: string;
  equity: string;
  bond: string;
  cash: string;
  interestRate: string;
  rrifConversionAge: string;
}
export const ACCOUNT_LABELS: Record<AccountPlan["type"], string> = {
  tfsa: "TFSA",
  rrsp: "RRSP",
  nonreg: "Non-registered",
  cash: "Cash account",
};
const accountOptions = addMenuOptions(ACCOUNT_LABELS);
export function accountDraft(account: AccountPlan): AccountDraft {
  if (account.type === "cash")
    return {
      id: account.id,
      name: account.name ?? "",
      type: "cash",
      balance: String(account.balance),
      bookValue: "",
      equity: "",
      bond: "",
      cash: "",
      interestRate: String((account.interestRate ?? 0) * 100),
      rrifConversionAge: "71",
    };
  const mix = account.assetMix ?? { equity: 0.6, bond: 0.3, cash: 0.1 };
  return {
    id: account.id,
    name: account.name ?? "",
    type: account.type,
    balance: String(account.balance),
    bookValue: account.bookValue === undefined ? "" : String(account.bookValue),
    equity: String(mix.equity * 100),
    bond: String(mix.bond * 100),
    cash: String(mix.cash * 100),
    interestRate: "0",
    rrifConversionAge: String(account.type === "rrsp" ? (account.rrifConversionAge ?? 71) : 71),
  };
}
export function readAccountDraft(draft: AccountDraft): { errors: string[]; item: AccountPlan } {
  const errors: string[] = [];
  const balance = requiredNumber(draft.balance, "Balance", errors, 0);
  if (draft.type === "cash") {
    const interestRate = requiredNumber(draft.interestRate, "Annual interest rate", errors, 0) / 100;
    return {
      errors,
      item: {
        id: draft.id,
        name: draft.name.trim() === "" ? undefined : draft.name.trim(),
        type: "cash",
        balance,
        bookValue: undefined,
        assetMix: undefined,
        interestRate,
      },
    };
  }
  const bookValue =
    draft.type === "nonreg" ? optionalNumber(draft.bookValue, "ACB / book value", errors, 0) : undefined;
  const equity = requiredNumber(draft.equity, "Equity allocation", errors, 0);
  const bond = requiredNumber(draft.bond, "Bond allocation", errors, 0);
  const cash = requiredNumber(draft.cash, "Cash allocation", errors, 0);
  if (Math.abs(equity + bond + cash - 100) > 0.1) errors.push("Asset mix must total 100%.");
  const rrifConversionAge =
    draft.type === "rrsp" ? requiredInteger(draft.rrifConversionAge, "Convert to RRIF at age", errors, 55) : undefined;
  if (rrifConversionAge !== undefined && rrifConversionAge > 71) {
    errors.push("Convert to RRIF at age must be at most 71.");
  }
  return {
    errors,
    item: {
      id: draft.id,
      name: draft.name.trim() === "" ? undefined : draft.name.trim(),
      type: draft.type,
      balance,
      bookValue,
      assetMix: { equity: equity / 100, bond: bond / 100, cash: cash / 100 },
      interestRate: undefined,
      ...(draft.type === "rrsp" ? { rrifConversionAge } : {}),
    },
  };
}
export function newAccountDraft(type: AccountPlan["type"] = "tfsa"): AccountDraft {
  return {
    id: makeId("account"),
    name: "",
    type,
    balance: "0",
    bookValue: "",
    equity: "60",
    bond: "30",
    cash: "10",
    interestRate: "0",
    rrifConversionAge: "71",
  };
}

export function AccountForm({
  account,
  onApply,
  onRemove,
  onClose,
}: {
  account: AccountPlan;
  onApply: (item: AccountPlan) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const { workspace } = useWorkspace();
  const { draft, change, errors, hasInvalidEdits } = useAutoApplyForm(account, accountDraft, readAccountDraft, onApply);
  const currentAge = workspace.plan.profile.currentAge;
  const parsedConversionAge = parseNumericText(draft.rrifConversionAge);
  const conversionAge = Number.isFinite(parsedConversionAge) ? parsedConversionAge : undefined;
  return (
    <ItemForm
      title={draft.name.trim() || (draft.type === "cash" ? "Cash account" : `${ACCOUNT_LABELS[draft.type]} account`)}
      errors={errors}
      hasInvalidEdits={hasInvalidEdits}
      onRemove={onRemove}
      onClose={onClose}
    >
      <TextField label="Name" value={draft.name} onChange={(name) => change({ name })} optional />
      <SelectField
        label="Account type"
        help="Choose the account’s tax treatment or a cash account with fixed interest."
        value={draft.type}
        choices={["tfsa", "rrsp", "nonreg", "cash"] as const}
        labels={ACCOUNT_LABELS}
        onChange={(type) =>
          change({
            type,
            ...(type !== "nonreg" ? { bookValue: "" } : {}),
            rrifConversionAge: type === "rrsp" ? draft.rrifConversionAge || "71" : "71",
            ...(type === "cash"
              ? { equity: "", bond: "", cash: "", interestRate: "0" }
              : { equity: "60", bond: "30", cash: "10" }),
          })
        }
      />
      <TextInput
        label="Current balance ($)"
        help="Enter the current balance in CAD."
        value={draft.balance}
        min="0"
        onChange={(balance) => change({ balance })}
      />
      {draft.type === "cash" ? (
        <TextInput
          label="Annual interest rate (%)"
          help="Enter the fixed rate this cash account earns each year."
          value={draft.interestRate}
          min="0"
          onChange={(interestRate) => change({ interestRate })}
        />
      ) : (
        <>
          {draft.type === "nonreg" && (
            <TextInput
              label="ACB / book value ($)"
              help="Enter the adjusted cost base in CAD. Blank uses the current balance."
              value={draft.bookValue}
              min="0"
              optional
              onChange={(bookValue) => change({ bookValue })}
            />
          )}
          <TextInput
            label="Equity (%)"
            help="Share invested in stocks. The three allocations must total 100%."
            value={draft.equity}
            min="0"
            onChange={(equity) => change({ equity })}
          />
          <TextInput
            label="Bonds (%)"
            help="Share invested in bonds."
            value={draft.bond}
            min="0"
            onChange={(bond) => change({ bond })}
          />
          <TextInput
            label="Cash (%)"
            help="Share held as cash inside this investment account."
            value={draft.cash}
            min="0"
            onChange={(cash) => change({ cash })}
          />
        </>
      )}
      {draft.type === "rrsp" && (
        <>
          <TextInput
            label="Convert to RRIF at age"
            value={draft.rrifConversionAge}
            min="55"
            max="71"
            step="1"
            onChange={(rrifConversionAge) => change({ rrifConversionAge })}
          />
          <p className="plan-help">
            A Registered Retirement Income Fund (RRIF) must start paying a minimum amount the year after conversion. The
            default is 71.
          </p>
          {conversionAge !== undefined && currentAge > conversionAge && (
            <p className="plan-help">
              You are already past this conversion age, so the projection treats this account as already converted and
              takes a RRIF minimum in the first year.
            </p>
          )}
        </>
      )}
    </ItemForm>
  );
}

export function AccountSummary({ account, onEdit }: { account: AccountPlan; onEdit: () => void }) {
  const label = ACCOUNT_LABELS[account.type];
  const details: [string, string][] =
    account.type === "cash"
      ? [
          [
            "Annual interest",
            account.interestRate === undefined ? "Not set (defaults to 0%)" : fmtPercent(account.interestRate),
          ],
        ]
      : [
          ...(account.type === "nonreg"
            ? [
                [
                  "ACB / book value",
                  account.bookValue === undefined ? "Not set (defaults to market value)" : fmtMoney(account.bookValue),
                ] as [string, string],
              ]
            : []),
          ...(account.type === "rrsp"
            ? [["Convert to RRIF at age", String(account.rrifConversionAge ?? 71)] as [string, string]]
            : []),
          ["Equity", fmtPercent(account.assetMix?.equity)],
          ["Bonds", fmtPercent(account.assetMix?.bond)],
          ["Investment cash", fmtPercent(account.assetMix?.cash)],
        ];
  return (
    <ReadOnlyItemCard
      title={account.name || `${label} account`}
      badge={label}
      primaryLabel="Current balance"
      primaryValue={fmtMoney(account.balance)}
      details={details}
      onEdit={onEdit}
    />
  );
}

export function AccountsEditor() {
  const { workspace } = useWorkspace();
  return (
    <CollectionEditor
      panel
      section="accounts"
      items={workspace.plan.accounts}
      readDraft={readAccountDraft}
      renderHeading={(add) => (
        <div className="section-heading">
          <div>
            <h2>Accounts</h2>
            <p>Balances, account type, and investments. Cash accounts earn their own fixed interest rate.</p>
          </div>
          <AddMenu label="Add account" options={accountOptions} onSelect={(type) => add(newAccountDraft(type))} />
        </div>
      )}
      renderForm={(item, handlers) => <AccountForm account={item} {...handlers} />}
      renderSummary={(item, onEdit) => <AccountSummary account={item} onEdit={onEdit} />}
      empty={<p className="empty-state">No accounts yet. Add a TFSA, RRSP, non-registered, or cash account.</p>}
    />
  );
}
