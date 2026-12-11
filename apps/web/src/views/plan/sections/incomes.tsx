import { useContext } from "react";
import { AddMenu, addMenuOptions } from "../../../components/AddMenu";
import type { AccountPlan, EmploymentContribution, IncomePlan } from "@retire-plan/engine";
import { useWorkspace } from "../../../store/api";
import {
  BenefitsTutorialLauncher,
  HideBenefitsTutorial,
  TUTORIAL_OPENER_ATTRIBUTE,
  useOpenBenefitsTutorial,
} from "../../../components/benefitsTutorial/BenefitsTutorialLauncher";
import { fmtMoney, fmtMoneyDetail, fmtPercent, fmtPercentInput } from "../../projection/fmt";
import { BenefitAmountGuide } from "../BenefitAmountGuide";
import { CollectionEditor } from "../CollectionEditor";
import {
  TextInput,
  TextField,
  SelectField,
  ItemForm,
  ReadOnlyItemCard,
  useAutoApplyForm,
  requiredNumber,
  optionalNumber,
  requiredInteger,
  optionalInteger,
  makeId,
  SetupStepContext,
} from "../fields";

export interface ContributionDraft {
  accountId: string;
  personalMode: EmploymentContribution["personal"]["mode"];
  personalValue: string;
  companyMode: EmploymentContribution["company"]["mode"];
  companyValue: string;
  recovery?: EmploymentContribution["recovery"];
}

export const CONTRIBUTION_MODES = {
  fixed: "Fixed annual amount",
  "salary-percent": "Percentage of base salary",
  match: "Match personal contribution",
};

export function contributionDraft(setup: EmploymentContribution): ContributionDraft {
  return {
    accountId: setup.accountId ?? "",
    personalMode: setup.personal.mode,
    personalValue:
      setup.personal.mode === "fixed" ? String(setup.personal.value) : fmtPercentInput(setup.personal.value),
    companyMode: setup.company.mode,
    companyValue: setup.company.mode === "fixed" ? String(setup.company.value) : fmtPercentInput(setup.company.value),
    recovery: setup.recovery,
  };
}

export function readContributionValue(raw: string, mode: string, label: string, errors: string[]): number {
  const amount = requiredNumber(raw, label, errors, 0);
  if (mode === "fixed") {
    const cents = Math.round(amount * 100);
    if (!Number.isSafeInteger(cents) || cents / 100 !== amount)
      errors.push(`${label} must be a dollar amount in whole cents.`);
    return amount;
  }
  if (amount > 100) errors.push(`${label} must be between 0% and 100%.`);
  return amount / 100;
}

export function rrspOptionLabel(account: AccountPlan, index: number): string {
  return account.name || `RRSP account ${index + 1}`;
}

export function EmploymentContributionFields({
  setup,
  accounts,
  onChange,
}: {
  setup?: ContributionDraft;
  accounts: AccountPlan[];
  onChange: (next: ContributionDraft | undefined) => void;
}) {
  const accountIds = accounts.map((account) => account.id);
  const missing = Boolean(setup?.accountId && !accountIds.includes(setup.accountId));
  return (
    <>
      <label className="plan-check">
        <input
          type="checkbox"
          checked={setup !== undefined}
          onChange={(event) =>
            onChange(
              event.currentTarget.checked
                ? {
                    accountId: accounts.length === 1 ? accounts[0]!.id : "",
                    personalMode: "fixed",
                    personalValue: "0",
                    companyMode: "match",
                    companyValue: "100",
                  }
                : undefined,
            )
          }
        />
        Set up employment RRSP contributions
      </label>
      {setup && (
        <>
          <SelectField
            label="Destination RRSP account"
            help="Choose the RRSP that receives both deposits."
            value={setup.accountId}
            choices={["", ...(missing ? [setup.accountId] : []), ...accountIds]}
            labels={Object.fromEntries([
              ["", "Choose an RRSP account"],
              ...accounts.map((account, index) => [account.id, rrspOptionLabel(account, index)]),
              ...(missing ? [[setup.accountId, "Unavailable RRSP account"]] : []),
            ])}
            onChange={(accountId) => onChange({ ...setup, accountId })}
          />
          {accounts.length === 0 && (
            <p className="plan-help">
              Add an RRSP with a unique account identifier in Accounts to select a destination.
            </p>
          )}
          <SelectField
            label="Personal contribution type"
            help="Choose a fixed annual amount or a percentage of base salary."
            value={setup.personalMode}
            choices={["fixed", "salary-percent"] as const}
            labels={CONTRIBUTION_MODES}
            onChange={(personalMode) => onChange({ ...setup, personalMode, personalValue: "0" })}
          />
          <TextInput
            label={
              setup.personalMode === "fixed"
                ? "Personal contribution ($ per year)"
                : "Personal contribution (% of base salary)"
            }
            help="Enter CAD per year or a percentage of base salary, as selected."
            value={setup.personalValue}
            min="0"
            keepInvalidDraft
            onChange={(personalValue) => onChange({ ...setup, personalValue })}
          />
          <SelectField
            label="Company contribution type"
            help="Choose a personal contribution match, fixed amount, or salary percentage."
            value={setup.companyMode}
            choices={["match", "fixed", "salary-percent"] as const}
            labels={CONTRIBUTION_MODES}
            onChange={(companyMode) =>
              onChange({ ...setup, companyMode, companyValue: companyMode === "match" ? "100" : "0" })
            }
          />
          <TextInput
            label={
              setup.companyMode === "match"
                ? "Company match (%)"
                : setup.companyMode === "fixed"
                  ? "Company contribution ($ per year)"
                  : "Company contribution (% of base salary)"
            }
            help="Enter CAD per year, a salary percentage, or the share of your deposit the company matches."
            value={setup.companyValue}
            min="0"
            keepInvalidDraft
            onChange={(companyValue) => onChange({ ...setup, companyValue })}
          />
          <p className="plan-help">
            A 100% match adds $1 for every $1 of your personal contribution that lands. Salary percentages use base pay
            after raises and before bonuses. Deposits follow this job’s pay schedule and are limited by RRSP room and,
            for your personal share, available net wages.
          </p>
          {setup.recovery && (
            <>
              <p className="draft-notice" role="status">
                Deposits are paused. Your previous formula was {fmtPercent(setup.recovery.previousSalaryRate)} of base
                salary, up to {fmtMoneyDetail(setup.recovery.previousAnnualCap)} per year. Confirm a fixed amount,
                salary percentage, or match to resume.
              </p>
              <button type="button" onClick={() => onChange({ ...setup, recovery: undefined })}>
                Use these contribution settings
              </button>
            </>
          )}
        </>
      )}
    </>
  );
}

export interface IncomeDraft {
  id: string;
  name: string;
  kind: IncomePlan["kind"];
  annualAmount: string;
  startAge: string;
  endAge: string;
  endAtRetirement: boolean;
  raiseRate: string;
  bonusRate: string;
  contribution?: ContributionDraft;
  /** Tax refund only: calculate the refund from a full RRSP contribution instead of a fixed amount. */
  assumeFullRrsp: boolean;
}
export function incomeDraft(income: IncomePlan): IncomeDraft {
  return {
    id: income.id,
    name: income.name ?? "",
    kind: income.kind,
    annualAmount: String(income.annualAmount),
    startAge: String(income.startAge),
    endAge: income.endAge === undefined ? "" : String(income.endAge),
    endAtRetirement: income.endAtRetirement === true,
    raiseRate: String(income.raiseRate * 100),
    bonusRate: income.bonusRate === undefined ? "" : fmtPercentInput(income.bonusRate),
    contribution: income.employmentContribution ? contributionDraft(income.employmentContribution) : undefined,
    assumeFullRrsp: income.assumeFullRrspContribution === true,
  };
}
export function newIncomeDraft(kind: IncomePlan["kind"], currentAge: number): IncomeDraft {
  return {
    id: makeId("income"),
    name: "",
    kind,
    annualAmount: "0",
    startAge: String(currentAge),
    endAge: "",
    endAtRetirement: kind === "employment",
    raiseRate: kind === "employment" ? "2" : "0",
    bonusRate: "",
    assumeFullRrsp: false,
  };
}
export const INCOME_LABELS: Record<IncomePlan["kind"], string> = {
  employment: "Employment",
  cpp: "CPP",
  oas: "OAS",
  other: "Other",
  "tax-refund": "Tax refund",
};
const INCOME_KIND_CHOICES = ["employment", "cpp", "oas", "other", "tax-refund"] as const;
const incomeOptions = addMenuOptions(INCOME_LABELS);
export function readIncomeDraft(
  draft: IncomeDraft,
  rrspAccounts: AccountPlan[] = [],
): { errors: string[]; item: IncomePlan } {
  const errors: string[] = [];
  const annualAmount = requiredNumber(draft.annualAmount, "Annual amount", errors, 0);
  const startAge = requiredInteger(draft.startAge, "Start age", errors, 1);
  const endAtRetirement = draft.kind === "employment" && draft.endAtRetirement;
  const endAge = endAtRetirement ? undefined : optionalInteger(draft.endAge, "End age", errors, 1);
  const raiseRate = requiredNumber(draft.raiseRate, "Annual raise (%)", errors, -100) / 100;
  // Bonus (employment only, fraction of the raised base): blank = intentional
  // unset, so the patch always carries the key — an explicit `bonusRate: undefined`
  // makes the plan/updateItem merge ({ ...stored, ...patch }) actually REMOVE a
  // previously stored bonus, mirroring the planned-sale checkbox fix. (JSON
  // autosave drops undefined; validation and the engine treat it as "no bonus".)
  const bonusPct =
    draft.kind === "employment" ? optionalNumber(draft.bonusRate, "Annual bonus (%)", errors, 0) : undefined;
  const bonusRate = bonusPct === undefined ? undefined : bonusPct / 100;
  const setup = draft.kind === "employment" ? draft.contribution : undefined;
  // Always carry the key so clearing the checkbox removes a stored flag on merge.
  const assumeFullRrspContribution = (draft.kind === "tax-refund" && draft.assumeFullRrsp) || undefined;
  let employmentContribution: EmploymentContribution | undefined;
  if (setup) {
    if (!rrspAccounts.some((account) => account.id === setup.accountId)) {
      errors.push("Choose an existing RRSP destination for employment contributions.");
    }
    employmentContribution = {
      accountId: setup.accountId || null,
      personal: {
        mode: setup.personalMode,
        value: readContributionValue(setup.personalValue, setup.personalMode, "Personal contribution", errors),
      },
      company: {
        mode: setup.companyMode,
        value: readContributionValue(setup.companyValue, setup.companyMode, "Company contribution", errors),
      },
      recovery: setup.recovery,
    };
  }
  if (endAge !== undefined && endAge < startAge) errors.push("End age must be on or after start age.");
  return {
    errors,
    item: {
      id: draft.id,
      name: draft.name.trim() === "" ? undefined : draft.name.trim(),
      kind: draft.kind,
      annualAmount,
      startAge,
      endAge,
      endAtRetirement: endAtRetirement || undefined,
      raiseRate,
      bonusRate,
      employmentContribution,
      assumeFullRrspContribution,
    },
  };
}
/**
 * Live preview of the STARTING annual pay: the configured annual amount is the
 * base at the salary's start age (raises then apply by age, exactly as before),
 * so the wording anchors to that start age rather than a projection-relative
 * "year 1" — the stream may start in the future or already be running.
 */
export function bonusPreview(draft: IncomeDraft): string | null {
  if (draft.kind !== "employment") return null;
  const base = Number(draft.annualAmount);
  const pct = Number(draft.bonusRate);
  if (
    draft.annualAmount.trim() === "" ||
    draft.bonusRate.trim() === "" ||
    !Number.isFinite(base) ||
    !Number.isFinite(pct) ||
    pct <= 0
  )
    return null;
  const bonus = (base * pct) / 100;
  return `Starting annual pay at age ${draft.startAge}: ${fmtMoney(base)} base + ${fmtMoney(bonus)} bonus = ${fmtMoney(base + bonus)}`;
}
export function IncomeForm({
  income,
  rrspAccounts,
  onApply,
  onRemove,
  onClose,
}: {
  income: IncomePlan;
  rrspAccounts: AccountPlan[];
  onApply: (item: IncomePlan) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const { draft, change, errors, hasInvalidEdits } = useAutoApplyForm(
    income,
    incomeDraft,
    (draft) => readIncomeDraft(draft, rrspAccounts),
    onApply,
  );
  const fullRrspRefund = draft.kind === "tax-refund" && draft.assumeFullRrsp;
  return (
    <ItemForm
      title={draft.name.trim() || INCOME_LABELS[draft.kind]}
      errors={errors}
      hasInvalidEdits={hasInvalidEdits}
      onRemove={onRemove}
      onClose={onClose}
    >
      <TextField label="Name" value={draft.name} onChange={(name) => change({ name })} optional />
      <SelectField
        label="Income type"
        help="Choose salary, CPP, OAS, other taxable income, or a non-taxable tax refund."
        value={draft.kind}
        choices={INCOME_KIND_CHOICES}
        labels={INCOME_LABELS}
        onChange={(kind) =>
          change({
            kind,
            ...(kind === "tax-refund" ? {} : { assumeFullRrsp: false }),
            ...(kind === "employment"
              ? {}
              : {
                  endAtRetirement: false,
                  ...(draft.endAtRetirement ? { endAge: "" } : {}),
                  bonusRate: "",
                  contribution: undefined,
                }),
          })
        }
      />
      {draft.kind === "tax-refund" && (
        <>
          <label className="plan-check">
            <input
              type="checkbox"
              checked={draft.assumeFullRrsp}
              onChange={(event) => change({ assumeFullRrsp: event.currentTarget.checked })}
            />
            Assume full RRSP contribution
          </label>
          <p className="plan-help">
            {draft.assumeFullRrsp
              ? "Each year the refund is the income tax saved by deducting your RRSP room: the deduction limit you entered in the first year, then 18% of the prior year’s earned income up to the annual limit, less all RRSP deposits that landed. It is paid only in years with salary, up to age 71. This estimate does not move money into an RRSP; add an RRSP savings step to model the deposit."
              : "Enter the refund you expect each year. Refunds are not taxable income."}
          </p>
        </>
      )}
      {!fullRrspRefund && (
        <TextInput
          label="Annual amount ($)"
          help="Enter the full-year amount in CAD at the starting age."
          value={draft.annualAmount}
          min="0"
          onChange={(annualAmount) => change({ annualAmount })}
        />
      )}
      <TextInput
        label="Start age"
        help="Your age in the first year this amount applies."
        value={draft.startAge}
        min="1"
        step="1"
        onChange={(startAge) => change({ startAge })}
      />
      {(draft.kind === "cpp" || draft.kind === "oas") && (
        <BenefitAmountGuide
          kind={draft.kind}
          incomeId={income.id}
          startAge={draft.startAge}
          onUseAnnualAmount={(annualAmount) => change({ annualAmount: annualAmount.toFixed(2) })}
        />
      )}
      {draft.kind === "employment" && (
        <label className="plan-check">
          <input
            type="checkbox"
            checked={draft.endAtRetirement}
            onChange={(event) => change({ endAtRetirement: event.currentTarget.checked })}
          />
          Until retirement
        </label>
      )}
      {draft.endAtRetirement ? (
        <p className="plan-help">The last paid age is one year before the projection’s retirement age.</p>
      ) : (
        <TextInput
          label="End age"
          help="Your age in the last year this amount applies. Blank continues through the projection."
          value={draft.endAge}
          min="1"
          step="1"
          optional
          onChange={(endAge) => change({ endAge })}
        />
      )}
      {!fullRrspRefund && (
        <TextInput
          label="Annual raise / indexing (%)"
          help="Annual change in this income after its first year."
          value={draft.raiseRate}
          onChange={(raiseRate) => change({ raiseRate })}
        />
      )}
      {draft.kind === "employment" && (
        <>
          <TextInput
            label="Annual bonus (%)"
            help="Share of base salary paid as a yearly bonus. Blank means no bonus."
            value={draft.bonusRate}
            min="0"
            optional
            keepInvalidDraft
            onChange={(bonusRate) => change({ bonusRate })}
          />
          {bonusPreview(draft) !== null && <p className="plan-help">{bonusPreview(draft)}</p>}
          <EmploymentContributionFields
            setup={draft.contribution}
            accounts={rrspAccounts}
            onChange={(contribution) => change({ contribution })}
          />
        </>
      )}
    </ItemForm>
  );
}

export function IncomeSummary({
  income,
  rrspAccounts,
  retirementAge,
  onEdit,
}: {
  income: IncomePlan;
  rrspAccounts: AccountPlan[];
  retirementAge: number;
  onEdit: () => void;
}) {
  const kind = INCOME_LABELS[income.kind];
  const linked = income.kind === "employment" && income.endAtRetirement === true;
  const activeAges =
    linked && retirementAge <= income.startAge
      ? "No active years in base projection"
      : `${income.startAge}–${linked ? retirementAge - 1 : (income.endAge ?? "ongoing")}`;
  const fullRrspRefund = income.kind === "tax-refund" && income.assumeFullRrspContribution === true;
  const details: [string, string][] = [[linked ? "Active ages (base)" : "Active ages", activeAges]];
  if (!fullRrspRefund) details.push(["Annual raise / indexing", fmtPercent(income.raiseRate)]);
  if (income.kind === "employment") {
    details.push([
      "Employment schedule",
      linked ? "Until retirement" : income.endAge === undefined ? "Ongoing" : "Fixed end age",
    ]);
  }
  if (income.kind === "employment" && (income.bonusRate ?? 0) > 0) {
    details.push(
      ["Annual bonus", fmtPercent(income.bonusRate!)],
      ["Starting annual pay", fmtMoney(income.annualAmount * (1 + income.bonusRate!))],
    );
  }
  const setup = income.employmentContribution;
  if (setup) {
    const index = rrspAccounts.findIndex((account) => account.id === setup.accountId);
    const destination = index === -1 ? "Choose an existing RRSP" : rrspOptionLabel(rrspAccounts[index]!, index);
    const describe = ({ mode, value }: EmploymentContribution["company"]) =>
      mode === "fixed"
        ? `${fmtMoneyDetail(value)} per year`
        : `${fmtPercent(value)} of ${mode === "match" ? "landed personal deposits" : "base salary"}`;
    details.push(
      ["Destination RRSP", destination],
      ["Personal contribution", describe(setup.personal)],
      ["Company contribution", describe(setup.company)],
    );
    if (setup.recovery)
      details.push(["Review required", "Deposits paused until you replace the previous capped formula"]);
  }
  return (
    <ReadOnlyItemCard
      title={income.name || kind}
      badge={kind}
      primaryLabel={fullRrspRefund ? "Refund basis" : "Configured annual amount"}
      primaryValue={fullRrspRefund ? "Full RRSP contribution" : fmtMoney(income.annualAmount)}
      details={details}
      onEdit={onEdit}
    />
  );
}

function EstimateBenefitsButton() {
  const openTutorial = useOpenBenefitsTutorial();
  return (
    openTutorial && (
      <button
        type="button"
        className="button-secondary button-compact plan-estimate-button"
        {...{ [TUTORIAL_OPENER_ATTRIBUTE]: "" }}
        onClick={openTutorial}
      >
        Estimate CPP &amp; OAS step by step
      </button>
    )
  );
}

export function IncomesEditor() {
  // The setup wizard offers the tutorial from its own Income prompt only, so the generic button and guide link stay
  // hidden in its detailed editor, even though that prompt provides a launcher above it.
  if (useContext(SetupStepContext)) {
    return (
      <HideBenefitsTutorial>
        <IncomesCollection />
      </HideBenefitsTutorial>
    );
  }
  return (
    <BenefitsTutorialLauncher>
      <IncomesCollection />
    </BenefitsTutorialLauncher>
  );
}

function IncomesCollection() {
  const { workspace, baseScenario } = useWorkspace();
  const accounts = workspace.plan.accounts;
  const ids = accounts.map((account) => account.id);
  const rrspAccounts = accounts.filter(
    (account, index) =>
      account.type === "rrsp" && ids.indexOf(account.id) === index && ids.lastIndexOf(account.id) === index,
  );
  return (
    <CollectionEditor
      panel
      section="incomes"
      items={workspace.plan.incomes}
      readDraft={(draft: IncomeDraft) => readIncomeDraft(draft)}
      renderHeading={(add) => (
        <div className="section-heading">
          <div>
            <h2>Income</h2>
            <p>
              Enter income and the ages when each stream starts and ends. End age is optional. Tax refunds are not
              taxed.
            </p>
          </div>
          <div className="item-actions">
            <EstimateBenefitsButton />
            <AddMenu
              label="Add income"
              options={incomeOptions}
              onSelect={(kind) => add(newIncomeDraft(kind, workspace.plan.profile.currentAge))}
            />
          </div>
        </div>
      )}
      renderForm={(item, handlers) => <IncomeForm income={item} rrspAccounts={rrspAccounts} {...handlers} />}
      renderSummary={(item, onEdit) => (
        <IncomeSummary
          income={item}
          rrspAccounts={rrspAccounts}
          retirementAge={baseScenario.retirementAge}
          onEdit={onEdit}
        />
      )}
      empty={<p className="empty-state">No income streams yet.</p>}
    />
  );
}
