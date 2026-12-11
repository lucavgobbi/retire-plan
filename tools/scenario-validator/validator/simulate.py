"""The year loop (SPEC §3 order, with §4-§12 details)."""

from __future__ import annotations

from dataclasses import dataclass, field

from .accounts import (
    Account,
    credit_cash_interest,
    deposit_pro_rata,
    eligible_rrsp,
    grow_account,
    is_converted,
    nonreg_grow_acb,
    of_type,
    rrif_share,
    rrsp_new_room,
    rrsp_next_room,
    tfsa_next_room,
    tfsa_start_room,
    type_balance,
    withdraw_pro_rata,
    withdraw_rrsp,
)
from .benefits import gis as gis_amount
from .benefits import gis_income_proxy, oas_for_age, rrif_minimum
from .load import Scenario
from .money import round_cent
from .mortgage import mortgage_year
from .output import YearResult, summarize
from .payroll import compute_payroll
from .policy import Job, PolicyContext, plan_employment_deposits, run_savings_policy
from .tables import indexed, load_tables
from .tax import TaxInputs, compute_tax, marginal_rate
from .withdrawals import fund_deficit


@dataclass
class SimulationResult:
    years: list[YearResult]
    warnings: list[str] = field(default_factory=list)
    summary: dict = field(default_factory=dict)


def _grown(amount: float, rate: float, start: int, age: int) -> float:
    return amount * (1 + rate) ** (age - start)


def _active(item: dict, age: int) -> bool:
    end = item.get("endAge")
    return item["startAge"] <= age and (end is None or age <= end)


def _sale(asset: dict) -> tuple[int, float] | None:
    """SPEC Appendix A: ``sellEvent`` = {age, costsPct}; absent means no sale."""
    s = asset.get("sellEvent")
    return None if s is None else (s["age"], s["costsPct"])


def simulate(
    plan: dict,
    scenario: Scenario,
    tables: dict | None = None,
    planned_draws: dict[int, float] | None = None,
) -> SimulationResult:
    """Run the deterministic projection from current age through end age inclusive (SPEC §2-§3)."""
    tables = tables or load_tables()
    tax_min = scenario.strategy == "tax-minimizing"
    if tax_min and planned_draws is None:
        raise ValueError(
            "scenario uses the tax-minimizing strategy: supply the engine's per-year plannedRrspDraw "
            "values as planned_draws (the optimizer is not reimplemented)"
        )
    planned_draws = planned_draws or {}

    prof = plan["profile"]
    birth, cur_age, end_age = prof["birthYear"], prof["currentAge"], prof["endAge"]
    ret = scenario.returns
    pay_cfg = scenario.payroll

    default_conv = tables["rrif"]["defaultConversionAge"]
    accounts = [
        Account(
            a["id"], a["type"], float(a["balance"]), a.get("assetMix"), float(a.get("interestRate") or 0.0),
            int(a.get("rrifConversionAge") if a.get("rrifConversionAge") is not None else default_conv),
        )
        for a in plan["accounts"]
    ]
    acb = sum(
        float(a["bookValue"]) if a.get("bookValue") is not None else float(a["balance"])
        for a in plan["accounts"]
        if a["type"] == "nonreg"
    )
    idle = 0.0
    assets = [{"def": a, "value": float(a["value"]), "sold": False, "sale": _sale(a)} for a in plan["assets"]]
    debt_def = plan["debts"][0] if plan["debts"] else None
    debt = float(debt_def["balance"]) if debt_def else 0.0
    tfsa_room = tfsa_start_room(cur_age, tables)
    rrsp_room = float(plan.get("rrspDeductionLimit") or 0.0)  # L_first (SPEC §8.2)
    prev_earned = 0.0  # earned income of the previous projected year (refund-stream new room)
    prev_w = prev_gains = prev_interest = 0.0  # prior-year GIS inputs (SPEC §7.2)

    warnings: list[str] = []
    years: list[YearResult] = []
    account_type = {a.id: a.type for a in accounts}
    account_by_id = {a.id: a for a in accounts}

    for age in range(cur_age, end_age + 1):
        cal_year = birth + age
        it = indexed(tables, cal_year)
        yr = YearResult(age=age)

        # ---- step 1: opening balances, cash interest (SPEC §3.1)
        opening_rrsp_by_id = {a.id: a.balance for a in accounts if a.type == "rrsp"}
        opening_rrsp = sum(opening_rrsp_by_id.values())
        cash_interest = credit_cash_interest(accounts)

        # ---- step 2: income streams, expenses, asset sales (SPEC §4)
        emp_parts: list[tuple[dict, float, float]] = []
        cpp = oas = other = fixed_refund = 0.0
        calc_refund_stream = None
        for inc in plan["incomes"]:
            if not _active(inc, age):
                continue
            kind = inc["kind"]
            amount = round_cent(_grown(inc["annualAmount"], inc.get("raiseRate", 0.0), inc["startAge"], age))
            if kind == "employment":
                if inc.get("endAtRetirement") and age >= scenario.retirement_age:
                    continue
                bonus = round_cent(amount * (inc.get("bonusRate") or 0.0))
                emp_parts.append((inc, amount, bonus))
            elif kind == "cpp":
                cpp += amount if scenario.cpp else 0.0
            elif kind == "oas":
                oas += oas_for_age(age, amount, tables) if scenario.oas else 0.0  # +10% at 75+ (SPEC §4.1)
            elif kind == "other":
                other += amount
            elif kind == "tax-refund":
                if inc.get("assumeFullRrspContribution"):
                    if calc_refund_stream is None:
                        calc_refund_stream = inc
                    else:
                        warnings.append(f"age {age}: additional assume-full-RRSP tax refund stream {inc['id']} ignored")
                else:
                    fixed_refund += amount
        emp = round_cent(sum(a + b for _, a, b in emp_parts))
        cpp, oas, other = round_cent(cpp), round_cent(oas), round_cent(other)
        expenses = round_cent(
            sum(_grown(e["annualAmount"], e.get("inflationRate", 0.0), e["startAge"], age) for e in plan["expenses"] if _active(e, age))
        )

        # ---- step 3: asset sales, mortgage payoff, routed proceeds (SPEC §3.3, §11.3)
        opening_debt = debt
        sale_gain = proceeds = home_proceeds = 0.0
        for a in assets:
            if a["sold"] or a["sale"] is None or a["sale"][0] != age:
                continue
            # SPEC-AMBIGUITY: costsPct is read as a literal fraction (0.04 = 4%).
            net = a["value"] * (1 - a["sale"][1])
            if a["def"]["kind"] == "primary-home":
                home_proceeds += net  # principal residence exemption: no taxable gain (SPEC §11.3)
            else:
                sale_gain += max(0.0, net - float(a["def"]["value"]))
            proceeds += net
            a["sold"], a["value"] = True, 0.0
        payoff = min(opening_debt, home_proceeds) if debt_def else 0.0
        debt -= payoff
        deposit_amount = proceeds - payoff
        if deposit_amount > 0:
            if of_type(accounts, "nonreg"):
                deposit_pro_rata(accounts, "nonreg", deposit_amount)
                acb += deposit_amount
            else:
                idle += deposit_amount

        # ---- step 4: mortgage, RRIF minimums, room, employment deposits, payroll (SPEC §3.4)
        if debt_def and debt > 0:
            sched = mortgage_year(debt, debt_def["rate"], debt_def["monthlyPayment"], debt_def.get("paymentFrequency"))
            if sched.negative_amortization:
                warnings.append(f"age {age}: negative amortization (payment below scheduled interest)")
        else:
            sched = mortgage_year(0.0, 0.0, 0.0, None)
        # SPEC-AMBIGUITY: SPEC §12 applies "payment amount" per period; the stored field is monthlyPayment,
        # used literally as the per-period amount for every frequency (biweekly pays it 26x).
        payments_due = sched.payments_due

        # RRIF minimum per converted account, from the opening balance and the age at Jan 1 (SPEC §7.3).
        # SPEC-AMBIGUITY: minimums and planned draws are not rounded internally (output rounds only).
        minimums = {
            a.id: rrif_minimum(opening_rrsp_by_id[a.id], age - 1, tables)
            for a in accounts
            if is_converted(a, age)
        }
        rrif_min = sum(minimums.values())
        conv_share = rrif_share(accounts, minimums)  # converted accounts' share of a discretionary draw

        def pension_of(w: float) -> float:
            """P: minimum + the converted accounts' share of the discretionary draw, only at 65+ (SPEC §5.1)."""
            if age < 65:
                return 0.0
            return rrif_min + max(0.0, w - rrif_min) * conv_share

        proactive = 0.0
        if tax_min:
            proactive = max(0.0, min(planned_draws.get(age, 0.0), opening_rrsp - rrif_min))
        w0 = rrif_min + proactive

        room_avail = rrsp_room  # L_t (SPEC §8.2): no room from the current year's pay
        jobs = []
        for inc, base, bonus in emp_parts:
            ec = inc.get("employmentContribution")
            dest = account_by_id.get(ec.get("accountId")) if ec else None
            ok = bool(ec) and not ec.get("recovery") and dest is not None and dest.type == "rrsp" and not is_converted(dest, age)
            jobs.append(Job(inc["id"], base, base + bonus, ec, ok))

        def payroll_for(benefit: float):
            return compute_payroll(
                emp + benefit,
                age,
                bool(pay_cfg and pay_cfg.cpp),
                bool(pay_cfg and pay_cfg.ei),
                bool(pay_cfg and pay_cfg.cpp_opt_out_65_69),
                cpp,
                tables,
                cal_year,
            )

        def inputs_for(pr, benefit: float, deduction: float, w: float, g: float) -> TaxInputs:
            return TaxInputs(
                employment=emp + benefit,
                other_income=cpp + oas + other + cash_interest,
                rrsp_withdrawals=w,
                net_capital_gains=g,
                rrsp_deductions=deduction,
                enhanced_cpp=pr.enhanced_cpp_deduction,
                oas_received=oas,
                base_cpp_credit=pr.cpp_base,
                ei_credit=pr.ei - pr.ei_refund,
                pension_eligible=pension_of(w),
                age=age,
            )

        def wage_tax(personal_total: float, company_total: float) -> float:
            """SPEC §8.3 (D1): incremental tax caused by the wages = max(0, tax(P) - tax(P without employment)).

            P has no RRSP/RRIF withdrawals of any kind, includes the sale gain, cash interest, CPP, OAS and other income,
            the employment (with the employer benefit), the employment RRSP deduction, the enhanced CPP deduction and the
            payroll credits; the comparison position drops employment, that deduction and the payroll items.
            """
            pr = payroll_for(company_total)
            with_wages = compute_tax(
                inputs_for(pr, company_total, personal_total + company_total, 0.0, sale_gain), it
            ).total
            no_wages = compute_tax(
                TaxInputs(
                    employment=0.0,
                    other_income=cpp + oas + other + cash_interest,
                    rrsp_withdrawals=0.0,
                    net_capital_gains=sale_gain,
                    rrsp_deductions=0.0,
                    enhanced_cpp=0.0,
                    oas_received=oas,
                    base_cpp_credit=0.0,
                    ei_credit=0.0,
                    pension_eligible=0.0,
                    age=age,
                ),
                it,
            ).total
            return max(0.0, with_wages - no_wages)

        def affordable(personal_total: float, company_total: float) -> bool:
            # SPEC §8.3: totalPersonal <= netWages + 1e-8, netWages = employment - net payroll cost - wageTax
            pr = payroll_for(company_total)
            return personal_total <= emp - pr.net_cost - wage_tax(personal_total, company_total) + 1e-8

        deposits, dep_warn = plan_employment_deposits(jobs, room_avail, affordable)
        warnings.extend(f"age {age}: {w}" for w in dep_warn)
        personal = sum(d.personal for d in deposits)
        benefit = sum(d.company + d.match for d in deposits)  # taxable employer RRSP benefit (employment setups)
        emp_deduction = personal + benefit
        named_cash = bool(of_type(accounts, "cash"))
        # D12 (SPEC §10.2): the full-RRSP refund needs either no RRSP account at all (hypothetical deduction) or some
        # RRSP account still unconverted (age <= its rrifConversionAge)
        rrsp_accounts = of_type(accounts, "rrsp")
        refund_gate_open = not rrsp_accounts or any(not is_converted(a, age) for a in rrsp_accounts)
        has_rrsp = bool(eligible_rrsp(accounts, age))
        # refund stream: new room is the entered limit in the first projected year, then min(18% x prior earned, limit)
        if age == cur_age:
            refund_new_room = rrsp_room
        else:
            refund_new_room = min(tables["rrsp"]["incomeRate"] * prev_earned, tables["rrsp"]["annualLimit"])

        # ---- steps 5-6: GIS, tax, spendable cash, policy; solved together (SPEC §3.5, §8.4)
        def quote(d: float, e: float) -> dict:
            """One pass with `d` personal and `e` legacy-employer policy RRSP dollars assumed deposited."""
            ben = benefit + e  # employer dollars taxable, pensionable and insurable like wages (SPEC §6)
            ded = emp_deduction + e + d
            pr = payroll_for(ben)
            gis = 0.0
            if age >= 65 and scenario.gis and scenario.oas and oas > 0:
                proxy = gis_income_proxy(
                    cpp=cpp,
                    prev_rrsp_withdrawals=prev_w,
                    other_income=other,
                    prev_taxable_gains=0.5 * max(0.0, prev_gains),
                    prev_cash_interest=prev_interest,
                    employment=emp,
                    payroll_net_cost=pr.net_cost,
                    tables=tables,
                )
                gis = gis_amount(proxy, tables)
            tax0 = compute_tax(inputs_for(pr, ben, ded, w0, sale_gain), it)
            refund = fixed_refund
            if calc_refund_stream is not None and emp > 0 and age <= 71 and refund_gate_open:
                extra = max(0.0, min(room_avail, refund_new_room) - ded)
                with_ded = compute_tax(inputs_for(pr, ben, ded + extra, w0, sale_gain), it).total
                refund += round_cent(max(0.0, tax0.total - with_ded))
            refund = round_cent(refund)
            spendable = round_cent(emp + cpp + oas + other + gis + refund + w0 + idle - pr.net_cost - personal)
            # SPEC-AMBIGUITY: the surplus/deficit test compares cent-rounded tax and mortgage payment (SPEC §5.6 "needs cents").
            obligation = round_cent(expenses + round_cent(tax0.total) + round_cent(payments_due))
            pol = None
            if spendable >= obligation:
                pol = run_savings_policy(
                    plan["savingsPolicy"],
                    PolicyContext(
                        age=age,
                        surplus=round_cent(spendable - obligation),
                        proactive_draw=proactive,
                        tfsa_room=tfsa_room,
                        rrsp_room=max(0.0, room_avail - emp_deduction),
                        debt_remaining=max(0.0, sched.end_balance),
                        # SPEC-AMBIGUITY: "named account" for TFSA/RRSP steps = at least one account of that type
                        # (step accountId not used for routing; flows are pro rata, SPEC §3.7). RRSP: unconverted only.
                        has_tfsa=bool(of_type(accounts, "tfsa")),
                        has_rrsp=has_rrsp,
                        has_nonreg=bool(of_type(accounts, "nonreg")),
                        has_named_cash=named_cash,
                        has_wages=emp > 0,
                        company_booked=benefit > 0,
                    ),
                )
            return {"pr": pr, "gis": gis, "tax0": tax0, "refund": refund, "spendable": spendable,
                    "obligation": obligation, "pol": pol, "ben": ben, "ded": ded}

        # least fixed point of d = personal policy RRSP dollars, e = legacy employer dollars (SPEC §8.4, J13)
        d = e = 0.0
        converged = False
        for _ in range(50):
            q = quote(d, e)
            nd, ne = (q["pol"].rrsp, q["pol"].rrsp_employer) if q["pol"] else (0.0, 0.0)
            if round_cent(nd) == round_cent(d) and round_cent(ne) == round_cent(e):
                converged = True
                break
            d, e = nd, ne
        if not converged:
            warnings.append(f"age {age}: RRSP deduction iteration did not converge in 50 passes")
            d, e = nd, ne
        pr, gis, tax0, refund = q["pr"], q["gis"], q["tax0"], q["refund"]
        spendable, obligation, pol, benefit_tax, deduction = q["spendable"], q["obligation"], q["pol"], q["ben"], q["ded"]

        # ---- step 6: surplus policy or deficit funding (SPEC §8-§9)
        w_tfsa = w_cash = w_nonreg = 0.0
        w_rrsp = w0
        gains = sale_gain
        c = dict.fromkeys(("tfsa", "rrsp", "nonreg", "cash"), 0.0)
        prepay = unpaid = shortfall = 0.0
        new_idle = 0.0

        if pol is not None:
            warnings.extend(f"age {age}: {w}" for w in pol.warnings)
            # flow order (SPEC §3.7): withdrawals, then policy contributions
            withdraw_rrsp(accounts, minimums, proactive)
            deposit_pro_rata(accounts, "tfsa", pol.tfsa)
            deposit_pro_rata(accounts, "rrsp", pol.rrsp + pol.rrsp_employer, age)
            deposit_pro_rata(accounts, "nonreg", pol.nonreg)
            acb += pol.nonreg
            deposit_pro_rata(accounts, "cash", pol.cash_named)
            new_idle = pol.idle_cash
            c["tfsa"], c["rrsp"], c["nonreg"] = pol.tfsa, pol.rrsp + pol.rrsp_employer, pol.nonreg
            # contributions.cash = explicit cash-step amounts only (captain ruling, SPEC §13.3); leftover idle cash is not a contribution
            c["cash"] = pol.cash_contrib
            prepay = pol.prepay
            employer_extra = pol.rrsp_employer
        else:
            employer_extra = 0.0
            need = round_cent(obligation - spendable)
            order = list(scenario.withdrawal_order)
            if named_cash and "cash" not in order:
                order.insert(0, "cash")
            available = {
                "cash": type_balance(accounts, "cash"),
                "tfsa": type_balance(accounts, "tfsa"),
                "rrsp": max(0.0, type_balance(accounts, "rrsp") - w0),
                "nonreg": type_balance(accounts, "nonreg"),
            }

            def tax_fn(w: float, g: float) -> float:
                return compute_tax(inputs_for(pr, benefit_tax, deduction, w, g), it).total

            res = fund_deficit(need, order, available, acb, tax_fn, w0, sale_gain)
            withdraw_pro_rata(accounts, "cash", res.cash)
            withdraw_pro_rata(accounts, "tfsa", res.tfsa)
            withdraw_rrsp(accounts, minimums, proactive + res.rrsp)
            withdraw_pro_rata(accounts, "nonreg", res.nonreg)
            acb = res.acb_after
            w_cash, w_tfsa, w_nonreg, w_rrsp = res.cash, res.tfsa, res.nonreg, w0 + res.rrsp
            gains = sale_gain + res.gains
            shortfall = round_cent(res.residual)
            if shortfall > 0:
                unpaid = min(payments_due, max(0.0, shortfall - expenses))  # SPEC §9.4
            new_idle = 0.0
        idle = new_idle

        # ---- step 7: employment RRSP deposits land after withdrawals (SPEC §3.7)
        for dep in deposits:
            amount = dep.personal + dep.company + dep.match
            if amount > 0:
                account_by_id[dep.account_id].balance += amount
                c["rrsp"] += amount
        acb = round_cent(acb)  # stored ACB rounded to cents at the end of the year's flows (SPEC §11.1)

        # ---- step 8: growth, assets, mortgage close, rooms, final tax (SPEC §3.8)
        for a in accounts:
            grow_account(a, ret["equity"], ret["bond"], ret["cash"])
        acb = nonreg_grow_acb(acb, type_balance(accounts, "nonreg"))  # growth leaves ACB unchanged
        for a in assets:
            if not a["sold"]:
                a["value"] = round_cent(a["value"] * (1 + float(a["def"].get("appreciationRate", 0.0))))
        if debt_def:
            debt = max(0.0, sched.end_balance + unpaid - prepay)

        all_rrsp_deposits = c["rrsp"]
        earned = emp + benefit + employer_extra  # gross employment + landed taxable employer RRSP benefits
        tfsa_room_closing = tfsa_next_room(tfsa_room, c["tfsa"], w_tfsa, age, tables)
        rrsp_room_closing = rrsp_next_room(rrsp_room, all_rrsp_deposits, earned, age, tables)
        tfsa_room, rrsp_room = tfsa_room_closing, rrsp_room_closing
        prev_earned = earned

        final_inputs = inputs_for(pr, benefit_tax, deduction, w_rrsp, gains)
        tr = compute_tax(final_inputs, it)
        mr = marginal_rate(final_inputs, it, conv_share)

        home = sum(a["value"] for a in assets if a["def"]["kind"] == "primary-home")
        other_assets = sum(a["value"] for a in assets if not a["def"]["kind"] == "primary-home")
        bal = {k: round_cent(type_balance(accounts, k)) for k in ("tfsa", "rrsp", "nonreg")}
        bal["cash"] = round_cent(type_balance(accounts, "cash") + idle)
        bal["home"], bal["otherAssets"], bal["debt"] = round_cent(home), round_cent(other_assets), round_cent(debt)
        net_worth = round_cent(
            sum(type_balance(accounts, k) for k in ("tfsa", "rrsp", "nonreg", "cash")) + idle + home + other_assets - debt
        )

        yr.employment, yr.cpp, yr.oas, yr.gis = emp, cpp, oas, gis
        yr.other = other + benefit + employer_extra
        yr.tax_refund = refund
        yr.payroll_total = pr.total
        yr.taxable_income = tr.taxable_income
        yr.federal, yr.provincial, yr.surtax, yr.oas_clawback, yr.tax_total = (
            tr.federal, tr.provincial, tr.surtax, tr.oas_clawback, tr.total,
        )
        yr.on_health_premium, yr.on_tax_reduction, yr.on_lift = tr.on_health_premium, tr.on_tax_reduction, tr.on_lift
        yr.mortgage_payoff = payoff
        yr.marginal_rate = mr
        yr.withdrawals = {"tfsa": w_tfsa, "rrsp": w_rrsp, "nonreg": w_nonreg, "cash": w_cash}
        yr.contributions = c
        yr.rrif_minimum = rrif_min
        yr.expenses, yr.shortfall = expenses, shortfall
        yr.balances, yr.net_worth = bal, net_worth
        yr.tfsa_room, yr.rrsp_room = tfsa_room, rrsp_room
        years.append(yr)

        prev_w, prev_gains, prev_interest = w_rrsp, gains, cash_interest

    return SimulationResult(years, warnings, summarize(years, scenario.retirement_age, warnings))
