import { useId, useLayoutEffect, useRef, useState, type ComponentProps, type FormEvent, type ReactNode } from "react";
import type { AccountType, AssetPlan, IncomePlan, PaymentFrequency, SectionKey } from "../domain/types";
import { useWorkspace } from "../store/api";
import { SetupPlanEditor } from "../views/plan/PlanView";
import { BenefitsTutorialLauncher, useOpenBenefitsTutorial } from "./benefitsTutorial/BenefitsTutorialLauncher";

export const SETUP_TOPICS = {
  Accounts: {
    section: "accounts",
    question: "What have you already saved or invested?",
    help: "Use current balances from your latest statements. Leave your home and other property for the next step.",
    item: "account",
  },
  Assets: {
    section: "assets",
    question: "Do you own a home or other assets?",
    help: "Use what each asset could sell for today, before subtracting any mortgage. Add the mortgage separately.",
    item: "asset",
  },
  Debts: {
    section: "debts",
    question: "Are you paying off a mortgage?",
    help: "Your mortgage statement has the balance, payment, and interest rate. You can skip this if you rent or own outright.",
    item: "mortgage",
  },
  Income: {
    section: "incomes",
    question: "Where does your income come from?",
    help: "Start with your salary before tax. Add pensions or other income separately so each can start at the right age.",
    item: "income source",
  },
  Expenses: {
    section: "expenses",
    question: "How much do you spend in a typical month?",
    help: "A rough estimate is fine. Include things like groceries, rent, insurance, and travel. Leave out mortgage payments you already entered.",
    item: "expense",
  },
  Savings: {
    section: "savingsPolicy",
    question: "Where should money left over each year go?",
    help: "Choose where the projection should put money after income taxes and expenses. Add destinations in the order you want to fund them.",
    item: "savings rule",
  },
} as const satisfies Record<string, { section: SectionKey; question: string; help: string; item: string }>;

export type SetupTopic = keyof typeof SETUP_TOPICS;

function NumberQuestion({
  name,
  question,
  hint,
  value,
  min = 0,
  max,
  whole,
  optional,
  onChange,
}: {
  name: string;
  question: string;
  hint: string;
  value?: string | number;
  min?: number;
  max?: number;
  whole?: boolean;
  optional?: boolean;
  onChange?: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="setup-field">
      <label htmlFor={id}>{question}</label>
      <p id={`${id}-hint`}>{hint}</p>
      <input
        id={id}
        name={name}
        aria-describedby={`${id}-hint`}
        type="number"
        inputMode={whole ? "numeric" : "decimal"}
        min={min}
        max={max}
        step={whole ? 1 : "any"}
        required={!optional}
        defaultValue={value}
        onChange={onChange ? (event) => onChange(event.currentTarget.value) : undefined}
      />
    </div>
  );
}

function ChoiceQuestion({ question, children }: { question: string; children: ReactNode }) {
  return (
    <label className="setup-field">
      <span>{question}</span>
      {children}
    </label>
  );
}

export function SetupProfile({ fresh, onContinue }: { fresh: boolean; onContinue: () => void }) {
  const { workspace, baseScenario, calendarYear, dispatch, setBaseScenario } = useWorkspace();
  const { birthYear, endAge } = workspace.plan.profile;
  const [birth, setBirth] = useState(fresh ? "" : String(birthYear));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    dispatch({
      type: "plan/setProfile",
      patch: { birthYear: Number(data.get("birth")), endAge: Number(data.get("end")) },
    });
    const retirementAge = Number(data.get("retirement"));
    if (retirementAge !== baseScenario.retirementAge) setBaseScenario({ retirementAge });
    onContinue();
  }
  const age = calendarYear - Number(birth);
  return (
    <form data-setup-entry className="setup-questions" onSubmit={submit}>
      <p className="setup-lead">
        A few dates give your plan a timeline. RetirePlan uses Ontario tax rules and Canadian dollars.
      </p>
      <NumberQuestion
        name="birth"
        question="What year were you born?"
        hint="Enter a four-digit year, such as 1981."
        value={birth}
        min={1000}
        max={calendarYear - 1}
        whole
        onChange={setBirth}
      />
      <NumberQuestion
        name="retirement"
        question="At what age do you expect to retire?"
        hint="An estimate is fine. If you’re already retired, enter the age you stopped working."
        value={baseScenario.retirementAge}
        min={1}
        whole
      />
      <NumberQuestion
        name="end"
        question="How far ahead should we look?"
        hint="Enter the last age you want to see in the projection. You can keep the age shown and change it later."
        value={endAge}
        min={birth && age > 0 ? age + 1 : 1}
        whole
      />
    </form>
  );
}

function QuickEntry({
  topic,
  onContinue,
  onClose,
}: {
  topic: SetupTopic;
  onContinue: () => void;
  onClose: () => void;
}) {
  const { workspace, dispatch } = useWorkspace();
  const { profile, accounts, savingsPolicy } = workspace.plan;
  const [accountType, setAccountType] = useState<AccountType>("tfsa");
  const [incomeKind, setIncomeKind] = useState<IncomePlan["kind"]>("employment");
  const form = useRef<HTMLFormElement>(null);
  const openTutorial = useOpenBenefitsTutorial();
  useLayoutEffect(() => {
    form.current?.querySelector<HTMLElement>("input, select")?.focus();
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const number = (name: string) => Number(data.get(name));
    const id = crypto.randomUUID();
    switch (topic) {
      case "Accounts":
        dispatch({
          type: "plan/addItem",
          section: "accounts",
          item:
            accountType === "cash"
              ? { id, type: accountType, balance: number("balance"), interestRate: number("interest") / 100 }
              : { id, type: accountType, balance: number("balance"), assetMix: { equity: 0.6, bond: 0.3, cash: 0.1 } },
        });
        break;
      case "Assets":
        dispatch({
          type: "plan/addItem",
          section: "assets",
          item: {
            id,
            kind: data.get("kind") as AssetPlan["kind"],
            value: number("value"),
            appreciationRate: number("growth") / 100,
          },
        });
        break;
      case "Debts":
        dispatch({
          type: "plan/addItem",
          section: "debts",
          item: {
            id,
            kind: "mortgage",
            balance: number("balance"),
            monthlyPayment: number("payment"),
            paymentFrequency: data.get("frequency") as PaymentFrequency,
            rate: number("rate") / 100,
            termYears: number("term"),
            amortizationYears: number("amortization"),
          },
        });
        break;
      case "Income":
        dispatch({
          type: "plan/addItem",
          section: "incomes",
          item: {
            id,
            kind: incomeKind,
            annualAmount: number("amount"),
            startAge: number("start"),
            raiseRate: 0,
            ...(incomeKind === "employment" ? { endAtRetirement: true } : {}),
          },
        });
        break;
      case "Expenses":
        dispatch({
          type: "plan/addItem",
          section: "expenses",
          item: {
            id,
            name: String(data.get("name")).trim() || "Living expenses",
            annualAmount: number("amount") * 12,
            startAge: profile.currentAge,
            inflationRate: number("inflation") / 100,
          },
        });
        break;
      case "Savings":
        dispatch({
          type: "plan/addItem",
          section: "savingsPolicy",
          item: {
            id,
            target: data.get("target") as AccountType,
            priority: Math.max(0, ...savingsPolicy.map((rule) => rule.priority)) + 1,
            ...(data.get("cap") === "" ? {} : { perYearCap: number("cap") }),
          },
        });
        break;
    }
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    onClose();
    if (submitter?.getAttribute("value") !== "stay") onContinue();
  }

  const accountChoices = [
    ["tfsa", "TFSA (Tax-Free Savings Account)"],
    ["rrsp", "RRSP (Registered Retirement Savings Plan)"],
    ["nonreg", "Non-registered investment account"],
    ["cash", "Cash or savings account"],
  ] as const;
  const savingsChoices = accountChoices.filter(([type]) => accounts.some((account) => account.type === type));
  return (
    <form ref={form} data-setup-entry className="item-surface setup-questions setup-quick-entry" onSubmit={submit}>
      {topic === "Accounts" && (
        <>
          <ChoiceQuestion question="What kind of account is it?">
            <select
              name="type"
              value={accountType}
              onChange={(event) => setAccountType(event.currentTarget.value as AccountType)}
            >
              {accountChoices.map(([type, label]) => (
                <option key={type} value={type}>
                  {label}
                </option>
              ))}
            </select>
          </ChoiceQuestion>
          <NumberQuestion
            name="balance"
            question="How much is in it today?"
            hint="Enter the total account value in CAD, such as 25000."
          />
          {accountType === "cash" ? (
            <NumberQuestion
              name="interest"
              question="What interest does it earn each year?"
              hint="Enter the annual rate as a percentage. Enter 0 for an account that earns no interest."
              value={0}
            />
          ) : (
            <p className="setup-note">
              For now, the projection uses a mix of 60% stocks, 30% bonds, and 10% cash. You can enter your actual mix
              and any adjusted cost base in the detailed account editor.
            </p>
          )}
        </>
      )}
      {topic === "Assets" && (
        <>
          <ChoiceQuestion question="What kind of asset is it?">
            <select name="kind">
              <option value="primary-home">My main home</option>
              <option value="other">Other property or asset</option>
            </select>
          </ChoiceQuestion>
          <NumberQuestion
            name="value"
            question="What is it worth today?"
            hint="Enter your best estimate in CAD, such as 650000."
          />
          <NumberQuestion
            name="growth"
            question="How much might its value change each year?"
            hint="Use a percentage. Enter 0 to keep the value flat, or a negative number if you expect it to fall."
            value={0}
            min={-100}
          />
        </>
      )}
      {topic === "Debts" && (
        <>
          <NumberQuestion
            name="balance"
            question="How much do you still owe?"
            hint="Use the remaining balance in CAD, such as 300000."
            min={0.01}
          />
          <ChoiceQuestion question="How often do you make a payment?">
            <select name="frequency">
              <option value="monthly">Every month</option>
              <option value="biweekly">Every two weeks</option>
              <option value="weekly">Every week</option>
            </select>
          </ChoiceQuestion>
          <NumberQuestion
            name="payment"
            question="How much is each payment?"
            hint="Enter one payment in CAD at the frequency you selected."
            min={0.01}
          />
          <NumberQuestion
            name="rate"
            question="What interest rate are you paying?"
            hint="Use the annual rate on your statement. For 4.5%, enter 4.5."
          />
          <NumberQuestion
            name="term"
            question="When does the current mortgage term end?"
            hint="Enter whole years until renewal. Round up if your statement shows months."
            min={1}
            whole
          />
          <NumberQuestion
            name="amortization"
            question="How long until the mortgage is paid off?"
            hint="Use the remaining amortization in whole years. This is often longer than the current term."
            min={1}
            whole
          />
        </>
      )}
      {topic === "Income" && (
        <>
          <ChoiceQuestion question="What kind of income is it?">
            <select
              name="kind"
              value={incomeKind}
              onChange={(event) => setIncomeKind(event.currentTarget.value as IncomePlan["kind"])}
            >
              <option value="employment">Salary or wages</option>
              <option value="cpp">Canada Pension Plan (CPP)</option>
              <option value="oas">Old Age Security (OAS)</option>
              <option value="other">Other income, such as a pension</option>
            </select>
          </ChoiceQuestion>
          <NumberQuestion
            name="amount"
            question="How much do you receive in a year?"
            hint="Enter the amount before taxes, in CAD. If you have a monthly estimate, multiply it by 12."
          />
          <NumberQuestion
            key={incomeKind}
            name="start"
            question="At what age does it start?"
            hint={
              incomeKind === "employment"
                ? "Use your current age if you're working now. This income stops at your retirement age."
                : "Use the age you first receive this income. If it has already started, you may use your current age."
            }
            value={incomeKind === "cpp" || incomeKind === "oas" ? undefined : profile.currentAge}
            min={1}
            whole
          />
          {openTutorial && (incomeKind === "cpp" || incomeKind === "oas") && (
            <div className="setup-field">
              <p>
                Not sure what to enter? The estimator works out CPP from your earnings history and OAS from your years
                living in Canada, and adds both to your plan.
              </p>
              <button type="button" onClick={openTutorial}>
                Estimate it step by step
              </button>
            </div>
          )}
          <p className="setup-note">
            The quick estimate keeps the amount flat. Use the detailed income editor for raises, bonuses, employer
            contributions, or an end date.
          </p>
        </>
      )}
      {topic === "Expenses" && (
        <>
          <ChoiceQuestion question="What is this spending for? (optional)">
            <input name="name" placeholder="For example, living expenses" />
          </ChoiceQuestion>
          <NumberQuestion
            name="amount"
            question="How much do you spend per month?"
            hint="Enter the average in CAD. We’ll convert it to an annual amount."
          />
          <NumberQuestion
            name="inflation"
            question="How much might this cost rise each year?"
            hint="Enter a percentage. Keep the starting assumption if you’re unsure, or enter 0 to keep the cost flat."
            value={2}
          />
        </>
      )}
      {topic === "Savings" && (
        <>
          <ChoiceQuestion question="Which account should get the extra money?">
            <select name="target">
              {savingsChoices.map(([type, label]) => (
                <option key={type} value={type}>
                  {label}
                </option>
              ))}
            </select>
          </ChoiceQuestion>
          <NumberQuestion
            name="cap"
            question="Is there a yearly limit for this rule? (optional)"
            hint="Enter the most to put into this account per year in CAD. Leave it blank for no extra limit from this rule."
            optional
          />
        </>
      )}
      <div className="setup-entry-actions">
        <button type="submit" value="stay" className="button-primary">
          Add this {SETUP_TOPICS[topic].item}
        </button>
        <button type="button" onClick={onClose}>
          Cancel this entry
        </button>
      </div>
    </form>
  );
}

function TopicQuestions({
  topic,
  adding,
  detailsOpen,
  onDetailsToggle,
  onAdd,
  onClose,
  onContinue,
}: {
  topic: SetupTopic;
  adding: boolean;
  detailsOpen: boolean;
  onDetailsToggle: (open: boolean) => void;
  onAdd: () => void;
  onClose: () => void;
  onContinue: () => void;
}) {
  const { workspace } = useWorkspace();
  const { section, help, item } = SETUP_TOPICS[topic];
  const count = workspace.plan[section].length;
  const canAdd = topic !== "Savings" || workspace.plan.accounts.length > 0;
  const addButton = useRef<HTMLButtonElement>(null);
  const wasAdding = useRef(false);
  useLayoutEffect(() => {
    if (!adding && wasAdding.current && !detailsOpen) addButton.current?.focus();
    wasAdding.current = adding;
  }, [adding, detailsOpen]);

  return (
    <>
      <p className="setup-lead">{help}</p>
      {count > 0 && (
        <p className="setup-note" role="status">
          {count === 1 ? "1 entry in your plan." : `${count} entries in your plan.`} Open the details below to review or
          edit them.
        </p>
      )}
      <div className="setup-guided" hidden={detailsOpen}>
        {adding && canAdd ? (
          <QuickEntry topic={topic} onContinue={onContinue} onClose={onClose} />
        ) : canAdd ? (
          <button ref={addButton} type="button" className="setup-add-answer" onClick={onAdd}>
            {count
              ? `Add another ${item}`
              : `Yes, add ${item === "account" || item === "asset" || item === "income source" || item === "expense" ? "an" : "a"} ${item}`}
          </button>
        ) : (
          <p className="setup-note">
            Add an account in the Accounts step to set up a savings destination. You can also skip this and come back
            later.
          </p>
        )}
      </div>
      <details className="setup-details" onToggle={(event) => onDetailsToggle(event.currentTarget.open)}>
        <summary>{count ? `Review entries or edit details` : "Open detailed editor"}</summary>
        <SetupPlanEditor step={topic} />
      </details>
    </>
  );
}

export function SetupTopicQuestions(props: ComponentProps<typeof TopicQuestions>) {
  const body = <TopicQuestions {...props} />;
  // Apply replaces the income being entered, so close the quick entry as well.
  return props.topic === "Income" ? (
    <BenefitsTutorialLauncher onApplied={props.onClose}>{body}</BenefitsTutorialLauncher>
  ) : (
    body
  );
}
