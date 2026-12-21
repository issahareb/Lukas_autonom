# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Legacy attempt selection and lossless prediction repair. No model or Docker."""
from contextlib import redirect_stdout, redirect_stderr
from hashlib import sha256
from io import StringIO
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import cleanup


class HistoricalAttempts(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        home = Path(tmp.name)
        self.root = home / "artifacts/run"
        self.root.mkdir(parents=True)
        self.work = home / "work"
        self.work.mkdir()
        self.tasks = home / "ids"
        self.tasks.write_text("test__one-1\ntest__two-2\n")
        self.ids = self.tasks.read_text().splitlines()
        self.log = self.root / "state.jsonl"
        self.predictions = self.root / "predictions.jsonl"
        env = patch.dict(os.environ, {"SWEBENCH_WORK_DIR": str(self.work), "CLAW_SINGLE_PASS": "0",
                                     "CLAW_LEGACY_RETRY": "1"}, clear=True)
        env.start()
        self.addCleanup(env.stop)

    def invoke(self, action, accepted=True):
        args = ["cleanup.py", str(self.root), action]
        if action in ("pending", "offen"):
            args.append(str(self.tasks))
        output = StringIO()
        with patch("sys.argv", args), redirect_stdout(output), redirect_stderr(StringIO()):
            if accepted:
                cleanup.main()
            else:
                with self.assertRaises(SystemExit) as failure:
                    cleanup.main()
                self.assertEqual(failure.exception.code, 2)
                self.assertEqual(output.getvalue(), "")
        return output.getvalue().splitlines()

    def attempt(self, state, error=None, patch_text="", iid=None):
        iid = iid or self.ids[0]
        record = dict(instance_id=iid, state=state, error=error, model="test", run_id="run",
                      started_at="2026-03-01T04:00:00Z", finished_at="2026-03-01T04:01:00Z",
                      patch_empty=patch_text == "")
        with self.log.open("a") as out:
            print(json.dumps(record), file=out)
        with self.predictions.open("a") as out:
            print(json.dumps(dict(instance_id=iid, model_name_or_path="test", model_patch=patch_text)), file=out)

    def test_patch_and_timeout_are_final_even_with_operator_notes(self):
        self.attempt("patch_collected", patch_text="source")
        self.attempt("timeout", iid=self.ids[1])
        (self.root / "wiederholen.txt").write_text(self.ids[1] + " 2027-01-01T12:00:00Z\n")
        self.assertEqual(self.invoke("offen"), [])
        self.assertEqual(self.invoke("pending"), [])

    def test_only_exact_infrastructure_incidents_are_candidates(self):
        self.attempt("failed", "agent_finish_reason=model_error")
        self.attempt("failed", "agent_finish_reason=max_turns", iid=self.ids[1])
        self.assertEqual(self.invoke("pending"), self.ids[:1])
        self.attempt("timeout")
        self.assertEqual(self.invoke("pending"), [])

    def test_unknown_or_inconsistent_history_never_dispatches(self):
        self.attempt("failed", "agent_finish_reason=model_error")
        state = self.log.read_text()
        for bad in ["{partial", "", state[:-1], state.replace('"run"', '"other"'),
                    state.replace('"failed"', '"running"'), state.replace('"failed"', '"unknown"'),
                    state.replace('"failed"', '"timeout", "state":"failed"'),
                    state.replace('"patch_empty": true', '"patch_empty": false')]:
            with self.subTest(case=bad):
                self.log.write_text(bad)
                self.invoke("pending", accepted=False)
        self.log.write_text(state)
        (self.root / self.ids[1] / "lukas").mkdir(parents=True)
        self.invoke("pending", accepted=False)

    def test_legacy_repair_keeps_originals_and_only_removes_confirmed_infra_entries(self):
        self.attempt("failed", "agent_finish_reason=error")
        self.attempt("patch_collected", patch_text="the first valid patch")
        before = self.predictions.read_bytes()
        untouched = self.log.read_bytes()
        previous = self.root / "predictions.jsonl.vorher"
        previous.write_text("older pre-existing archive")
        self.invoke("predictions")
        self.assertEqual(json.loads(self.predictions.read_text())["model_patch"], "the first valid patch")
        archive = self.root / ("predictions.jsonl." + sha256(before).hexdigest() + ".bak")
        self.assertEqual(archive.read_bytes(), before)
        self.assertEqual(previous.read_text(), "older pre-existing archive")
        self.assertEqual(self.log.read_bytes(), untouched)
        self.assertEqual(archive.stat().st_mode & 0o077, 0)
        self.assertEqual(self.invoke("pending"), self.ids[1:])
        self.invoke("praediktionen")
        self.assertEqual(archive.read_bytes(), before)

    def test_conflicting_real_results_cannot_be_cherry_picked(self):
        self.attempt("patch_collected", patch_text="first")
        self.attempt("patch_collected", patch_text="second")
        before = self.predictions.read_bytes()
        self.invoke("predictions", accepted=False)
        self.assertEqual(self.predictions.read_bytes(), before)

    def test_requires_matching_opt_in_and_refuses_frozen_workspaces(self):
        self.attempt("failed", "agent_finish_reason=error")
        for key in ("CLAW_LEGACY_RETRY", "CLAW_SINGLE_PASS", "SWEBENCH_WORK_DIR"):
            with patch.dict(os.environ):
                del os.environ[key]
                self.invoke("offen", accepted=False)
        for marker in (self.root / ".guard.lock", self.work / ".frozen-run",
                       self.root / "contract.json", self.root / ".shell-pass"):
            marker.touch()
            self.invoke("offen", accepted=False)
            marker.unlink()
        (self.root / self.ids[0]).mkdir()
        (self.root / self.ids[0] / "dispatch.json").touch()
        self.invoke("offen", accepted=False)


if __name__ == "__main__":
    unittest.main()
