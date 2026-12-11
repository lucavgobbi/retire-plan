import copy
import unittest

from validator.load import load_workspace, migrate


def plan():
    return {
        "profile": {"birthYear": 1980, "currentAge": 45, "province": "ON", "endAge": 90},
        "accounts": [
            {"id": "r1", "type": "rrsp", "balance": 1000, "assetMix": {"equity": 1, "bond": 0, "cash": 0}},
            {"id": "t1", "type": "tfsa", "balance": 500},
        ],
        "assets": [],
        "debts": [],
        "incomes": [{"id": "i1", "kind": "employment", "annualAmount": 50000, "startAge": 45, "raiseRate": 0}],
        "expenses": [{"id": "e1", "annualAmount": 20000, "startAge": 45, "inflationRate": 0.02}],
        "savingsPolicy": [{"id": "s1", "priority": 1, "target": "tfsa"}],
    }


def workspace(**extra):
    ws = {"schemaVersion": 3, "plans": [{"meta": {"id": "plan-1", "name": "P"}, "plan": plan()}], "scenarios": []}
    ws.update(extra)
    return ws


def delta(**kw):
    d = {"id": "sc-1", "name": "Early", "basePlanId": "plan-1", "simMode": "deterministic", "overrides": {}}
    d.update(kw)
    return d


class ScenarioResolutionTests(unittest.TestCase):
    def test_absent_base_scenario_uses_defaults(self):
        _, sc = load_workspace(workspace())
        self.assertEqual(sc.retirement_age, 65)
        self.assertEqual(sc.returns, {"equity": 0.05, "bond": 0.02, "cash": 0.0})
        self.assertEqual(sc.withdrawal_order, ["tfsa", "nonreg", "rrsp"])
        self.assertEqual((sc.cpp, sc.oas, sc.gis), (True, True, True))
        self.assertEqual(sc.strategy, "manual")
        self.assertIsNone(sc.payroll)

    def test_base_values_and_delta_overrides(self):
        base = {
            "retirementAge": 60,
            "returnAssumptions": {"equity": 0.07, "bond": 0.03, "cash": 0.01},
            "withdrawalOrder": ["rrsp", "tfsa", "nonreg"],
            "benefits": {"cpp": True, "oas": False, "gis": True},
            "payroll": {"cpp": True, "ei": False, "cppOptOut65to69": False},
        }
        ws = workspace(baseScenario=base, scenarios=[delta(overrides={"retirementAge": 55, "returnAssumptions": {"equity": 0.01, "bond": 0.01, "cash": 0.0}})])
        _, b = load_workspace(ws)
        self.assertEqual((b.id, b.retirement_age, b.oas), ("base", 60, False))
        _, d = load_workspace(ws, "sc-1")
        self.assertEqual(d.retirement_age, 55)
        self.assertEqual(d.returns, {"equity": 0.01, "bond": 0.01, "cash": 0.0})  # whole object replaced
        self.assertEqual(d.withdrawal_order, ["rrsp", "tfsa", "nonreg"])  # inherited from base
        self.assertFalse(d.oas)  # benefits inherited from base
        self.assertTrue(d.payroll.cpp and not d.payroll.ei)  # payroll inherited from base

    def test_select_by_name_and_delta_wins_over_base(self):
        ws = workspace(
            baseScenario={"benefits": {"cpp": False, "oas": True, "gis": True}, "withdrawalStrategy": "tax-minimizing"},
            scenarios=[delta(benefits={"cpp": True, "oas": True, "gis": False}, withdrawalStrategy="manual", payroll={"cpp": True, "ei": True, "cppOptOut65to69": True})],
        )
        _, sc = load_workspace(ws, "Early")
        self.assertEqual((sc.cpp, sc.gis), (True, False))
        self.assertEqual(sc.strategy, "manual")
        self.assertTrue(sc.payroll.cpp_opt_out_65_69)

    def test_absent_payroll_stays_off(self):
        _, sc = load_workspace(workspace(scenarios=[delta()]), "sc-1")
        self.assertIsNone(sc.payroll)

    def test_unknown_scenario_and_unsaved_remap(self):
        with self.assertRaises(ValueError):
            load_workspace(workspace(), "nope")
        _, sc = load_workspace(workspace(scenarios=[delta(basePlanId="unsaved")]), "sc-1")
        self.assertEqual(sc.id, "sc-1")


class RejectionTests(unittest.TestCase):
    def rejects(self, ws):
        with self.assertRaises(ValueError):
            load_workspace(ws)

    def test_envelope_errors(self):
        self.rejects(workspace(plans=[]))
        ws = workspace()
        ws["plans"].append(copy.deepcopy(ws["plans"][0]))
        self.rejects(ws)
        self.rejects(workspace(schemaVersion=4))

    def test_plan_errors(self):
        for mutate in (
            lambda p: p["profile"].update(province="BC"),
            lambda p: p["profile"].update(endAge=121),
            lambda p: p["accounts"][0].update(balance=-1),
            lambda p: p["accounts"][0].update(id="t1"),  # duplicate id
            lambda p: p["accounts"][0].update(assetMix={"equity": 0.5, "bond": 0.4, "cash": 0.0}),
            lambda p: p["debts"].extend(
                [{"id": "d1", "kind": "mortgage", "rate": 0.05, "balance": 1, "monthlyPayment": 1}, {"id": "d2", "kind": "mortgage", "rate": 0.05, "balance": 1, "monthlyPayment": 1}]
            ),
            lambda p: p["expenses"][0].update(inflationRate=-1.5),
            lambda p: p["savingsPolicy"][0].update(perYearCap=-5),
            lambda p: p.pop("incomes"),
        ):
            ws = workspace()
            mutate(ws["plans"][0]["plan"])
            self.rejects(ws)

    def test_unknown_enum_values_raise_instead_of_being_guessed(self):
        for mutate in (
            lambda p: p["incomes"][0].update(kind="Employment"),
            lambda p: p["incomes"][0].update(kind="taxrefund"),
            lambda p: p["assets"].append({"id": "a", "kind": "primaryhome", "value": 1, "appreciationRate": 0}),
            lambda p: p["savingsPolicy"][0].update(target="TFSA"),
            lambda p: p["savingsPolicy"][0].update(target="mortgageprepay"),
            lambda p: p["incomes"][0].update(
                employmentContribution={"accountId": "r1", "personal": {"mode": "percent", "value": 1}, "company": {"mode": "fixed", "value": 1}}
            ),
            lambda p: p["incomes"][0].update(
                employmentContribution={"accountId": "r1", "personal": {"mode": "match", "value": 1}, "company": {"mode": "fixed", "value": 1}}
            ),
            lambda p: p["debts"].append({"id": "d", "kind": "mortgage", "rate": 0.05, "balance": 1, "monthlyPayment": 1, "paymentFrequency": "bi-weekly"}),
            lambda p: p["debts"].append({"id": "d", "kind": "loan", "rate": 0.05, "balance": 1, "monthlyPayment": 1}),
            lambda p: p["assets"].append({"id": "a", "kind": "other", "value": 1, "appreciationRate": 0, "sellEvent": {"age": 50}}),
        ):
            ws = workspace()
            mutate(ws["plans"][0]["plan"])
            self.rejects(ws)
        self.rejects(workspace(baseScenario={"simMode": "Deterministic"}))
        self.rejects(workspace(baseScenario={"withdrawalStrategy": "taxMinimizing"}))

    def test_unknown_keys_on_schema_objects_are_rejected(self):
        home = {"id": "a", "kind": "other", "value": 1, "appreciationRate": 0}
        for mutate in (
            lambda p: p["assets"].append({**home, "sale": {"age": 50, "costsPct": 0}}),  # alias of sellEvent
            lambda p: p["assets"].append({**home, "sellEvent": {"age": 50, "costsPct": 0, "taxPct": 0}}),
            lambda p: p["profile"].update(retirementAge=60),
            lambda p: p["accounts"][0].update(depositPriority=1),
            lambda p: p["accounts"][0]["assetMix"].update(gold=0),
            lambda p: p["incomes"][0].update(employerContributionRate=0.04),
            lambda p: p["incomes"][0].update(
                employmentContribution={"accountId": "r1", "personal": {"mode": "fixed", "value": 1, "cap": 2}, "company": {"mode": "fixed", "value": 1}}
            ),
            lambda p: p["incomes"][0].update(
                employmentContribution={"accountId": "r1", "personal": {"mode": "fixed", "value": 1}, "company": {"mode": "fixed", "value": 1}, "recovery": {"cap": 1}}
            ),
            lambda p: p["expenses"][0].update(growth=0.1),
            lambda p: p["savingsPolicy"][0].update(accountId="t1"),
            lambda p: p["debts"].append({"id": "d", "kind": "mortgage", "rate": 0.05, "balance": 1, "monthlyPayment": 1, "payment": 2}),
            lambda p: p.update(extra=[]),
        ):
            ws = workspace()
            mutate(ws["plans"][0]["plan"])
            self.rejects(ws)
        self.rejects(workspace(baseScenario={"retirement": 60}))
        self.rejects(workspace(baseScenario={"returnAssumptions": {"equity": 0.1, "bond": 0.1, "cash": 0.1, "inflation": 0.02}}))
        ws = workspace(scenarios=[delta(overrides={"retirementAge": 55, "withdrawalOrderr": []})])
        with self.assertRaises(ValueError):
            load_workspace(ws, "sc-1")
        ws = workspace(scenarios=[delta(notes="x")])
        with self.assertRaises(ValueError):
            load_workspace(ws, "sc-1")
        # documented optional extras stay accepted
        load_workspace(workspace(scenarios=[delta(mcConfig={})]), "sc-1")
        ws = workspace()
        ws["plans"][0]["plan"]["benefitEstimates"] = {"anything": 1}
        load_workspace(ws)

    def test_every_scenario_is_validated_not_only_the_selected_one(self):
        good = delta(id="ok", name="Good")
        for bad in (
            delta(id="bad", name="Bad", notes="x"),  # unknown key
            delta(id="bad", name="Bad", overrides={"retirementAge": 55, "withdrawalOrderr": []}),
            delta(id="bad", name="Bad", overrides={"withdrawalOrder": ["tfsa", "rrsp"]}),
            delta(id="bad", name="Bad", overrides={"retirementAge": 1.5}),
            delta(id="bad", name="Bad", benefits={"cpp": "no", "oas": True, "gis": True}),
            delta(id="bad", name="Bad", payroll={"cpp": True, "ei": True}),
            delta(id="bad", name="Bad", withdrawalStrategy="whatever"),
            delta(id="bad", name="Bad", simMode="nonsense"),
            delta(id="bad", name="Bad", basePlanId="other-plan"),
        ):
            ws = workspace(scenarios=[good, bad])
            with self.assertRaises(ValueError, msg=str(bad)):
                load_workspace(ws, "ok")  # the bad scenario is NOT the selected one
            with self.assertRaises(ValueError):
                load_workspace(ws)  # nor does the base scenario selection skip it
        # a valid unselected scenario of another (unsupported) mode is fine
        load_workspace(workspace(scenarios=[good, delta(id="mc", name="MC", simMode="montecarlo")]), "ok")

    def test_income_booleans_must_be_json_booleans(self):
        for flag in ("endAtRetirement", "assumeFullRrspContribution"):
            for bad in ("false", "true", 0, 1, None, []):
                ws = workspace()
                ws["plans"][0]["plan"]["incomes"][0][flag] = bad
                self.rejects(ws)
            ws = workspace()
            ws["plans"][0]["plan"]["incomes"][0][flag] = False
            load_workspace(ws)

    def test_rrif_conversion_age_and_opening_limit_validation(self):
        # SPEC §1.6/Appendix A: rrifConversionAge integer 55-71 on RRSP accounts only; rrspDeductionLimit >= 0
        for bad in (54, 72, 65.5, "65", True):
            ws = workspace()
            ws["plans"][0]["plan"]["accounts"][0]["rrifConversionAge"] = bad
            with self.assertRaises(ValueError, msg=repr(bad)):
                load_workspace(ws)
        ws = workspace()
        ws["plans"][0]["plan"]["accounts"][1]["rrifConversionAge"] = 65  # a TFSA
        with self.assertRaises(ValueError):
            load_workspace(ws)
        for bad in (-1, "5", None and 0, float("inf")):
            if bad is None:
                continue
            ws = workspace()
            ws["plans"][0]["plan"]["rrspDeductionLimit"] = bad
            with self.assertRaises(ValueError, msg=repr(bad)):
                load_workspace(ws)
        for good in (55, 65, 71):
            ws = workspace()
            ws["plans"][0]["plan"]["accounts"][0]["rrifConversionAge"] = good
            ws["plans"][0]["plan"]["rrspDeductionLimit"] = 12345.67
            load_workspace(ws)

    def test_flags_must_be_json_booleans(self):
        ok = {"cpp": True, "oas": True, "gis": True}
        load_workspace(workspace(baseScenario={"benefits": ok}))
        for flags in ({"cpp": "false", "oas": True, "gis": True}, {"cpp": 1, "oas": True, "gis": True}, {"cpp": None, "oas": True, "gis": True}, {"cpp": True, "oas": True}):
            self.rejects(workspace(baseScenario={"benefits": flags}))
            self.rejects(workspace(baseScenario={"payroll": flags}))
        self.rejects(workspace(baseScenario={"payroll": {"cpp": "true", "ei": False, "cppOptOut65to69": False}}))
        ws = workspace(scenarios=[delta(benefits={"cpp": "no", "oas": True, "gis": True})])
        with self.assertRaises(ValueError):
            load_workspace(ws, "sc-1")

    def test_bad_withdrawal_order(self):
        self.rejects(workspace(baseScenario={"withdrawalOrder": ["tfsa", "rrsp"]}))


class MigrationTests(unittest.TestCase):
    def test_v0_and_v1_files_load(self):
        ws = workspace()
        del ws["schemaVersion"]
        self.assertEqual(migrate(ws)["schemaVersion"], 3)
        ws["schemaVersion"] = 1
        self.assertEqual(migrate(ws)["schemaVersion"], 3)

    def test_v1_to_v2_legacy_employer_contribution(self):
        ws = workspace(schemaVersion=1)
        p = ws["plans"][0]["plan"]
        p["incomes"][0]["employerContributionRate"] = 0.04
        p["accounts"][0]["depositPriority"] = 1
        p["accounts"][0]["annualDepositLimit"] = 7000
        out = migrate(ws)["plans"][0]["plan"]
        inc = out["incomes"][0]
        self.assertNotIn("employerContributionRate", inc)
        ec = inc["employmentContribution"]
        self.assertEqual(ec["accountId"], "r1")
        self.assertEqual(ec["personal"]["value"], 0)
        self.assertEqual(ec["company"], {"mode": "salary-percent", "value": 0.04})
        self.assertEqual(ec["personal"], {"mode": "fixed", "value": 0})
        self.assertNotIn("recovery", ec)
        self.assertNotIn("depositPriority", out["accounts"][0])
        self.assertNotIn("annualDepositLimit", out["accounts"][0])
        load_workspace(ws)  # and it still validates

    def test_v1_to_v2_capped_setup_gets_recovery_marker(self):
        ws = workspace(schemaVersion=1)
        inc = ws["plans"][0]["plan"]["incomes"][0]
        inc["employerContributionRate"] = 0.05
        inc["employerContributionAnnualCap"] = 2000
        rec = migrate(ws)["plans"][0]["plan"]["incomes"][0]["employmentContribution"]["recovery"]
        self.assertEqual(rec, {"previousSalaryRate": 0.05, "previousAnnualCap": 2000})

    def test_unrecognised_legacy_shapes_are_rejected(self):
        def legacy(**inc):
            ws = workspace(schemaVersion=1)
            ws["plans"][0]["plan"]["incomes"][0].update(inc)
            return ws

        for bad in (
            legacy(employerContributionRate="4%"),
            legacy(employerContributionRate=-0.1),
            legacy(employerContributionAnnualCap=1000),  # cap without a rate
            legacy(employerContributionRate=0.04, employerContributionAnnualCap="x"),
            legacy(employerContributionRate=0.04, employmentContribution={"accountId": None}),
            legacy(kind="other", employerContributionRate=0.04),
        ):
            with self.assertRaises(ValueError):
                migrate(bad)
        ws = workspace(schemaVersion=1)
        ws["plans"][0]["plan"]["accounts"][0]["depositPriority"] = "first"
        with self.assertRaises(ValueError):
            migrate(ws)

    def test_destination_is_null_when_rrsp_priority_is_not_unique(self):
        ws = workspace(schemaVersion=1)
        p = ws["plans"][0]["plan"]
        p["accounts"].append({"id": "r2", "type": "rrsp", "balance": 1})
        p["accounts"][0]["depositPriority"] = 1
        p["accounts"][2]["depositPriority"] = 1
        p["incomes"][0]["employerContributionRate"] = 0.04
        self.assertIsNone(migrate(ws)["plans"][0]["plan"]["incomes"][0]["employmentContribution"]["accountId"])

    def test_migration_does_not_mutate_input(self):
        ws = workspace(schemaVersion=1)
        ws["plans"][0]["plan"]["incomes"][0]["employerContributionRate"] = 0.04
        before = copy.deepcopy(ws)
        migrate(ws)
        self.assertEqual(ws, before)


if __name__ == "__main__":
    unittest.main()
