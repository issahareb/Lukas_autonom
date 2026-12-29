# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Regression tests for the published evidence. Mutate temporary copies only."""
import contextlib
import io
import json
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

CHECKS = runpy.run_path(str(Path(__file__).with_name("check_docs.py")))
ROOT = CHECKS["ROOT"]
CLAW = CHECKS["CLAW"]
WILD = CHECKS["WILD"]
GUIDE = ROOT / "docs/benchmark-costs.md"


class EvidenceTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def substitute(self, fn, **overrides):
        return patch.dict(CHECKS[fn].__globals__, overrides)

    def test_core_license_transition_preserves_exact_source_check(self):
        study = ROOT / "artifacts/api-server/bench/business"
        with patch.object(sys, "path", [str(study), *sys.path]):
            check = runpy.run_path(str(study / "analysis.py"))["check_sources"]
        journal = ROOT / "docs/benchmarks/grok-4.7/data/portfolio-live.jsonl"
        with journal.open(encoding="utf-8") as records:
            header = json.loads(next(records))
        check(header, 1)
        read = Path.read_bytes

        def changed(path):
            data = read(path)
            if path.resolve() == ROOT / "lib/lukas-core/src/agent/linked-decision.ts":
                return data + b"\nexport const changed = true;\n"
            return data

        with patch.object(Path, "read_bytes", changed):
            with self.assertRaisesRegex(AssertionError, "Different task"):
                check(header, 1)

    def test_driver_includes_all_seven_sources(self):
        with patch.object(sys, "argv", ["check_docs.py"]), patch.object(subprocess, "run") as call:
            with contextlib.redirect_stdout(io.StringIO()):
                CHECKS["main"]()
        self.assertEqual([x.kwargs["cwd"] for x in call.call_args_list],
                         [CLAW, WILD, CHECKS["KNOWN"], CHECKS["DYNAMIC"], CHECKS["SOAK"],
                          CHECKS["WILD3"], CHECKS["TAU"], ROOT])
        self.assertEqual(call.call_args_list[-1].args[0][-1], str(ROOT / "scripts/benchmark_index.py"))
        self.assertTrue(all(x.kwargs["check"] for x in call.call_args_list))

    def test_changed_task_and_summary(self):
        for name in ("results.csv", "summary.json", "verify.py"):
            shutil.copyfile(WILD / name, self.root / name)

        def verify():
            return subprocess.run([sys.executable, "-I", "-S", "-B", "verify.py"], cwd=self.root,
                                  capture_output=True, encoding="utf-8", timeout=15)

        self.assertEqual(verify().returncode, 0)
        for file, old, new, diagnostic in (
            ("results.csv", ",0.3267,0.0000,", ",0.3267,0.8188,", "unexpected results.csv"),
            ("summary.json", "46.5080", "56.5080", "differs from the original"),
            ("summary.json", "48056384", "58056384", "differs from the original"),
            ("summary.json", '"tasks": 60', '"tasks": 61, "tasks": 60', "duplicate summary key"),
        ):
            with self.subTest(field=old):
                target = self.root / file
                data = target.read_bytes()
                self.assertIn(old.encode(), data)
                target.write_bytes(data.replace(old.encode(), new.encode(), 1))
                result = verify()
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(diagnostic, result.stderr)
                target.write_bytes(data)

    def test_synchronized_errors_in_both_languages(self):
        intro, localized = (path.read_text(encoding="utf-8") for path in
                            (ROOT / "README.md", ROOT / "README.de.md"))
        wild = json.loads((WILD / "summary.json").read_text(encoding="utf-8"))
        for left, right, altered in (
            ("48.435%", "48,435 %", "50.000%"),
            ("242/278", "242/278", "243/278"),
            ("1.97", "1,97", "2.00"),
            ("45.922%", "45,922 %", "53.111%"),
            ("20 grading checks on 16", "20 Nachprüfungen für 16", "20"),
            ("16 new agent attempts", "16 neue Lösungsversuche", "0"),
        ):
            with self.subTest(field=left):
                self.assertIn(left, intro)
                self.assertIn(right, localized)
                with self.assertRaises(ValueError):
                    CHECKS["verify_disclosures"](intro.replace(left, altered),
                                                 localized.replace(right, altered), wild)

    def test_task_identity_and_cache_counts(self):
        for name in ("lukas-ds-mini50-1", "lukas-v2-mini50-1"):
            pilot = CHECKS["HISTORY"] / (name + ".md")
            destination = self.root / pilot.name
            if pilot.with_suffix(".json").exists():
                shutil.copyfile(pilot.with_suffix(".json"), destination.with_suffix(".json"))
            roster = {r["instance_id"] for r in CHECKS["rows"](CLAW / "results.csv")}
            text = pilot.read_text(encoding="utf-8")
            destination.write_text(text, encoding="utf-8")
            self.assertEqual(CHECKS["pilot_totals"](destination, roster)[:2], (50, 38))
            for wrong in (text.replace("django__django-11790", "django__django-11815", 1),
                          text.replace("✅", "❌", 1)):
                destination.write_text(wrong, encoding="utf-8")
                with self.assertRaises(ValueError):
                    CHECKS["pilot_totals"](destination, roster)

    def test_unrelated_leaderboard_snapshot(self):
        html = self.root / "index.html"
        html.write_text("<html>Another table</html>", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "reference index"):
            CHECKS["reference_rows"](html)

    def test_reference_table_forgery(self):
        path = CLAW / "reference-table-2.csv"
        (self.root / path.name).write_bytes(path.read_bytes().replace(b"286,36", b"286,39"))
        with self.substitute("reference_rows", CLAW=self.root):
            with self.assertRaisesRegex(ValueError, "Table 2"):
                CHECKS["reference_rows"]()

    def test_denominators_and_price_formula(self):
        copied = self.root / "docs/benchmark-costs.md"
        copied.parent.mkdir()
        original = GUIDE.read_text(encoding="utf-8")
        with self.substitute("check_costs", ROOT=self.root):
            for old, new in (("270 → 277", "277 → 282"), ("0.0903", "0.0880"),
                             ("0.1259", "0.1790"), ("619,190,510", "610,190,510"),
                             ("USD 16.0686", "USD 14.0000"), ("USD 0.0753", "USD 0.0211"),
                             ("3,478,955", "3,478,000")):
                with self.subTest(original=old):
                    self.assertIn(old, original)
                    copied.write_text(original.replace(old, new), encoding="utf-8")
                    with self.assertRaises(ValueError):
                        CHECKS["check_costs"]()

    def test_grading_event_count(self):
        for filename in ("results.csv", "reference-table-2.csv"):
            shutil.copyfile(CLAW / filename, self.root / filename)
        source = (CLAW / "README.md").read_text(encoding="utf-8")
        with self.substitute("check_costs", CLAW=self.root):
            for before, after in (("Axios 5316 | 2", "Axios 5316 | 3"), ("Druid 13704", "Druid 11760"),
                                  ("USD 16.067820744", "USD 19.067820744")):
                with self.subTest(original=before):
                    self.assertIn(before, source)
                    (self.root / "README.md").write_text(source.replace(before, after), encoding="utf-8")
                    with self.assertRaises(ValueError):
                        CHECKS["check_costs"]()


if __name__ == "__main__":
    unittest.main()
