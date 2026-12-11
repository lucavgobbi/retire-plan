"""`check` behaviour: summary/scenario comparison and the empty-fixture exit code."""

import contextlib
import copy
import io
import json
import os
import tempfile
import unittest

from validator.cli import check_fixtures, cmd_compare, diff_documents
from validator.load import load_workspace
from validator.output import year_subset
from validator.simulate import simulate

from test_e2e_small import build  # synthetic two-year workspace


def years():
    plan, scenario = load_workspace(build())
    return [year_subset(y) for y in simulate(plan, scenario).years]


def make_root(fixtures: dict | None):
    root = tempfile.TemporaryDirectory()
    os.makedirs(os.path.join(root.name, "fixtures"))
    for name, doc in (fixtures or {}).items():
        with open(os.path.join(root.name, "fixtures", name), "w", encoding="utf-8") as fh:
            json.dump(doc, fh)
    return root


def quiet(fn, *a):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        rc = fn(*a)
    return rc, out.getvalue() + err.getvalue()


class CheckTests(unittest.TestCase):
    def test_no_fixtures_exits_nonzero(self):
        root = make_root(None)
        self.addCleanup(root.cleanup)
        rc, text = quiet(check_fixtures, root.name, False)
        self.assertEqual(rc, 1)
        self.assertIn("no fixtures", text)
        # a directory holding only the manifest / planned-draw files is still "no fixtures"
        root2 = make_root({"manifest.json": {"scenarioByFixture": {}}, "x.planned-draws.json": {}})
        self.addCleanup(root2.cleanup)
        self.assertEqual(quiet(check_fixtures, root2.name, False)[0], 1)

    def test_write_then_check_passes_and_detects_changes(self):
        root = make_root({"a.json": build()})
        self.addCleanup(root.cleanup)
        self.assertEqual(quiet(check_fixtures, root.name, True)[0], 0)
        self.assertEqual(quiet(check_fixtures, root.name, False)[0], 0)
        path = os.path.join(root.name, "expected", "a.json")
        with open(path, encoding="utf-8") as fh:
            doc = json.load(fh)
        doc["summary"]["finalNetWorth"] += 5
        with open(path, "w", encoding="utf-8") as fh:
            json.dump(doc, fh)
        rc, text = quiet(check_fixtures, root.name, False)
        self.assertEqual(rc, 1)
        self.assertIn("summary.finalNetWorth", text)


class DiffDocumentTests(unittest.TestCase):
    def doc(self):
        return {
            "scenario": {"id": "s", "name": "n"},
            "summary": {"success": False, "failureAge": 70, "finalNetWorth": 1000.0},
            "years": years(),
        }

    def fields(self, a, b):
        return sorted(d["field"] for d in diff_documents(a, b))

    def test_identical(self):
        self.assertEqual(self.fields(self.doc(), self.doc()), [])

    def test_each_mismatch_is_reported(self):
        for path, value, field in (
            (("scenario", "id"), "t", "scenario.id"),
            (("scenario", "name"), "m", "scenario.name"),
            (("summary", "success"), True, "summary.success"),
            (("summary", "failureAge"), 71, "summary.failureAge"),
            (("summary", "finalNetWorth"), 1002.0, "summary.finalNetWorth"),
        ):
            other = self.doc()
            other[path[0]][path[1]] = value
            self.assertEqual(self.fields(self.doc(), other), [field])

    def test_failure_age_present_vs_absent_and_net_worth_tolerance(self):
        other = self.doc()
        del other["summary"]["failureAge"]
        self.assertEqual(self.fields(self.doc(), other), ["summary.failureAge"])
        within = self.doc()
        within["summary"]["finalNetWorth"] = 1000.9  # within the $1.00 summary tolerance
        self.assertEqual(self.fields(self.doc(), within), [])

    def test_missing_final_net_worth_is_a_mismatch(self):
        other = self.doc()
        del other["summary"]["finalNetWorth"]
        self.assertEqual(self.fields(self.doc(), other), ["summary.finalNetWorth"])


if __name__ == "__main__":
    unittest.main()


class CompareCommandTests(unittest.TestCase):
    def write(self, tmp, name, doc):
        path = os.path.join(tmp, name)
        with open(path, "w", encoding="utf-8") as fh:
            json.dump(doc, fh)
        return path

    def run_compare(self, expected, actual):
        with tempfile.TemporaryDirectory() as tmp:
            args = type("A", (), {})()
            args.expected, args.actual = self.write(tmp, "e.json", expected), self.write(tmp, "a.json", actual)
            args.tol, args.json = 1.0, False
            return quiet(cmd_compare, args)

    def doc(self):
        return {"summary": {"success": True, "finalNetWorth": 86955.15}, "years": years()}

    def test_identical_passes_and_engine_style_document_without_identity_passes(self):
        self.assertEqual(self.run_compare(self.doc(), self.doc())[0], 0)
        expected = self.doc()
        expected["scenario"] = {"id": "s", "name": "n"}  # the engine document carries no identity
        self.assertEqual(self.run_compare(expected, self.doc())[0], 0)

    def test_summary_and_identity_differences_fail(self):
        for mutate in (
            lambda d: d["summary"].update(success=False),
            lambda d: d["summary"].update(finalNetWorth=1.0),
            lambda d: d["summary"].update(failureAge=41),
            lambda d: d.pop("summary"),
        ):
            actual = self.doc()
            mutate(actual)
            rc, text = self.run_compare(self.doc(), actual)
            self.assertEqual(rc, 1, text)
        a, b = self.doc(), self.doc()
        a["scenario"], b["scenario"] = {"id": "s", "name": "n"}, {"id": "t", "name": "n"}
        self.assertEqual(self.run_compare(a, b)[0], 1)

    def test_documents_without_years_are_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            for bad in ({}, {"summary": {}}, {"years": []}, {"years": "x"}, []):
                args = type("A", (), {})()
                args.expected, args.actual = self.write(tmp, "e.json", bad), self.write(tmp, "a.json", bad)
                args.tol, args.json = 1.0, False
                with self.assertRaises(ValueError):
                    cmd_compare(args)
