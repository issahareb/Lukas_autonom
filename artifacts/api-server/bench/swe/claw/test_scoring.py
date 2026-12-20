# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Vertragstests mit isolierten Eingabedateien, ohne Benchmark-Aufrufe."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class Auswertung(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.ids = self.root / "liste"
        self.ids.write_text("django__x-1\nsphinx-doc__x-2\n")

    def report(self, iid, resolved, cost=None, model="test"):
        p = self.root / "logs/run_evaluation/lauf" / model / iid
        p.mkdir(parents=True)
        (p / "report.json").write_text(json.dumps({iid: {"resolved": resolved}}))
        result = self.root / "artifacts/lauf" / iid / "lukas"
        result.mkdir(parents=True, exist_ok=True)
        (result / "result.json").write_text(json.dumps({"usage": {"costUsd": cost}}))

    def auswerten(self, *args, valid=True):
        proc = subprocess.run([sys.executable, Path(__file__).with_name("scoring.py"),
                               "lauf", self.ids, "--work", self.root, "--bench", self.root,
                               "--out", self.root, *args], capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0 if valid else 2, proc.stderr)
        if valid:
            return json.loads((self.root / "lauf.json").read_text())

    def test_never_grade_synthetic_data(self):
        self.report("django__x-1", True)
        path = self.root / "logs/run_evaluation/lauf/test/django__x-1/report.json"
        path.write_text(json.dumps({"django__x-1":{"resolved":True,"synthetic":True}}))
        self.auswerten(valid=False)

    def test_partial(self):
        self.report("django__x-1", True)
        result = self.auswerten()
        self.assertIsNone(result["quote"])
        self.assertIsNone(result["gemeldeteKostenUsd"])
        self.assertEqual(result["ausgewertet"], 1)

    def test_complete(self):
        self.report("django__x-1", True, 0.01)
        self.report("sphinx-doc__x-2", False, 0.02)
        result = self.auswerten()
        self.assertEqual((result["quote"], result["gemeldeteKostenUsd"]), (50, 0.03))

    def test_duplicate(self):
        self.ids.write_text("django__x-1\ndjango__x-1\n")
        self.auswerten(valid=False)

    def test_ambiguous(self):
        self.report("django__x-1", True)
        self.report("django__x-1", False, model="other")
        self.auswerten(valid=False)

    def test_lite(self):
        self.auswerten("--lite80", valid=False)
        owners = ["django", "apache", "preactjs", "tokio-rs", "caddyserver",
                  "rubocop", "laravel", "redis"]
        ids = [f"{owner}__test-{n}" for owner in owners for n in range(10)]
        self.ids.write_text("\n".join(ids))
        self.auswerten("--lite80", valid=False)
        for iid in ids:
            self.report(iid, False)
        self.assertEqual(self.auswerten("--lite80")["ausgewertet"], 80)


if __name__ == "__main__":
    unittest.main()
