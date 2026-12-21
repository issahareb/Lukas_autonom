# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Exercise isolated reports without running the benchmark."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class Scoring(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.ids = self.root / "list"
        self.ids.write_text("django__x-1\nsphinx-doc__x-2\n")

    def report(self, iid, resolved, cost=None, model="test"):
        p = self.root / "logs/run_evaluation/run" / model / iid
        p.mkdir(parents=True)
        (p / "report.json").write_text(json.dumps({iid: {"resolved": resolved}}))
        result = self.root / "artifacts/run" / iid / "lukas"
        result.mkdir(parents=True, exist_ok=True)
        (result / "result.json").write_text(json.dumps({"usage": {"costUsd": cost}}))

    def score(self, *args, valid=True):
        proc = subprocess.run([sys.executable, Path(__file__).with_name("scoring.py"),
                               "run", self.ids, "--work", self.root, "--bench", self.root,
                               "--out", self.root, *args], capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0 if valid else 2, proc.stderr)
        if valid:
            return json.loads((self.root / "run.json").read_text())

    def test_never_grade_synthetic_data(self):
        self.report("django__x-1", True)
        path = self.root / "logs/run_evaluation/run/test/django__x-1/report.json"
        path.write_text(json.dumps({"django__x-1":{"resolved":True,"synthetic":True}}))
        self.score(valid=False)

    def test_synthetic_and_guarded_tasks_stay_separate_even_without_a_verdict(self):
        for marker in ["django__x-1/.synthetic", ".synthetic", "contract.json", ".guard.lock",
                       "django__x-1/dispatch.json"]:
            path = self.root / "artifacts/run" / marker
            path.parent.mkdir(parents=True, exist_ok=True)
            path.touch()
            with self.subTest(marker=marker):
                self.score(valid=False)
            path.unlink()

    def test_ambiguous_official_records_never_score(self):
        self.report("django__x-1", True)
        path = self.root / "logs/run_evaluation/run/test/django__x-1/report.json"
        for raw in ['{"django__x-1":{"resolved":false,"resolved":true}}',
                    '{"django__x-1":{"resolved":true},"alien":{}}',
                    '{"django__x-1":{"resolved":true,"patch_successfully_applied":"false"}}',
                    '{"django__x-1":{"resolved":true,"patch_successfully_applied":false}}',
                    '{"django__x-1":{"resolved":true,"tests_status":{"FAIL_TO_PASS":{"failure":["a"]}}}}',
                    '{"django__x-1":{"resolved":true,"tests_status":{"PASS_TO_PASS":{"failure":"x"}}}}',
                    '{"django__x-1":{"resolved":true,"tests_status":[]}}', '[]', '{partial']:
            path.write_text(raw)
            with self.subTest(report=raw):
                self.score(valid=False)
        path.rename(self.root / "moved")
        path.symlink_to(self.root / "moved")
        self.score(valid=False)

    def usage(self, iid="django__x-1", **changes):
        file = self.root / "artifacts/run" / iid / "lukas/result.json"
        usage = dict(input=2_000, cacheRead=3_000, cacheWrite=0, output=1_000,
                     unpriced=0, unmeasured=0, incompleteCache=0, attempts=1, costUsd=0.005)
        usage.update(changes)
        file.write_text(json.dumps(dict(usage=usage, turns=3, durationSeconds=5)))

    def test_bad_usage_does_not_count_as_zero_or_positive(self):
        self.report("django__x-1", True)
        for key, value in (("costUsd", False), ("costUsd", -0.5), ("costUsd", float("nan")),
                           ("input", -1), ("input", "4"), ("output", True), ("cacheRead", -1),
                           ("attempts", 0), ("cacheWrite", 0.1), ("incompleteCache", 2)):
            self.usage(**{key: value})
            with self.subTest(key=key, value=value):
                self.score(valid=False)

    def test_paid_and_common_price_use_all_tasks_and_separate_missingness(self):
        self.report("django__x-1", True, 0.005)
        self.report("sphinx-doc__x-2", False)
        result = self.score()
        self.assertIsNone(result["gemeldeteKostenUsd"])
        self.assertIsNone(result["reportedPerResolvedUsd"])
        self.assertIsNone(result["referenceCostUsd"])
        self.assertEqual(result["knownCostUsd"], 0.005)
        self.assertIsNone(result["tokens"]["input"])
        self.usage()
        self.usage("sphinx-doc__x-2")
        result = self.score()
        self.assertEqual((result["resolved"], result["graded"], result["instances"]), (1, 2, 2))
        self.assertEqual(result["reportedPerResolvedUsd"], 0.01)
        self.assertEqual(result["referencePerResolvedUsd"], 0.003636)
        self.assertEqual(result["results"][0]["turns"], 3)
        self.assertEqual(result["results"][0]["seconds"], 5)
        self.assertEqual(result["resolved"], result["geloest"])
        for issue in (dict(incompleteCache=1), dict(cacheWrite=10), dict(cacheRead=None), dict(unmeasured=1)):
            self.usage(**issue)
            record = self.score()
            self.assertIsNone(record["referencePerResolvedUsd"])
            self.assertIsNone(record["referenceCostUsd"])
        self.usage(unpriced=1, costUsd=None)
        record = self.score()
        self.assertIsNone(record["reportedPerResolvedUsd"])
        self.assertEqual(record["referencePerResolvedUsd"], 0.003636)
        self.assertEqual(record["graded"], 2)

    def test_failed_or_repeated_attempts_never_get_an_unearned_discount(self):
        self.report("django__x-1", False, 0.005)
        self.report("sphinx-doc__x-2", False, 0.002)
        result = self.score()
        self.assertEqual(result["quote"], 0)
        self.assertIsNone(result["reportedPerResolvedUsd"])
        (self.root / "artifacts/run/django__x-1/legacy-retry-1").mkdir()
        self.assertIsNone(self.score()["reportedCostUsd"])

    def test_incomplete_cost_and_output_preservation(self):
        self.report("django__x-1", True, 0.0)
        partial = self.score()
        self.assertEqual(partial["knownCostUsd"], 0)
        self.assertIsNone(partial["reportedPerResolvedUsd"])
        self.assertIn("pending", (self.root / "run.md").read_text().lower())
        file = self.root / "run.json"
        first = file.read_bytes()
        self.report("sphinx-doc__x-2", False, 0.005)
        self.score()
        self.assertTrue(any(f.read_bytes() == first for f in self.root.glob("run.json.*.bak")))
        self.assertEqual(file.stat().st_mode & 0o077, 0)
        file.unlink()
        file.symlink_to(self.ids)
        original = self.ids.read_bytes()
        self.score(valid=False)
        self.assertEqual(self.ids.read_bytes(), original)

    def test_partial(self):
        self.report("django__x-1", True)
        result = self.score()
        self.assertIsNone(result["quote"])
        self.assertIsNone(result["gemeldeteKostenUsd"])
        self.assertEqual(result["ausgewertet"], 1)

    def test_complete(self):
        self.report("django__x-1", True, 0.01)
        self.report("sphinx-doc__x-2", False, 0.02)
        result = self.score()
        self.assertEqual((result["quote"], result["gemeldeteKostenUsd"]), (50, 0.03))

    def test_duplicate(self):
        self.ids.write_text("django__x-1\ndjango__x-1\n")
        self.score(valid=False)

    def test_ambiguous(self):
        self.report("django__x-1", True)
        self.report("django__x-1", False, model="other")
        self.score(valid=False)

    def test_lite(self):
        self.score("--lite80", valid=False)
        owners = ["django", "apache", "preactjs", "tokio-rs", "caddyserver",
                  "rubocop", "laravel", "redis"]
        ids = [f"{owner}__test-{n}" for owner in owners for n in range(10)]
        self.ids.write_text("\n".join(ids))
        self.score("--lite80", valid=False)
        for iid in ids:
            self.report(iid, False)
        self.assertEqual(self.score("--lite80")["ausgewertet"], 80)


if __name__ == "__main__":
    unittest.main()
