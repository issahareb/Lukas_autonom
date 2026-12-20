# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Drive the installed Node bundle with controlled HTTP 402 and 503 responses."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from rehearse import HERE, MARKER, MODEL
from claw_swebench.claws import get_adapter
from unittest.mock import patch


class Incidents(unittest.TestCase):
    def exercise(self, fault):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        task = Path(temp.name)
        repo = task / "toy"
        repo.mkdir()
        (task / ".synthetic").write_text(MARKER)
        (repo / "calc.py").write_text("def number():\n    return -1\n")
        (repo / "test_calc.py").write_text(
            "import unittest,calc\nclass Check(unittest.TestCase):\n def test_number(self): self.assertEqual(calc.number(),0)\n")
        env = dict(PATH=os.environ["PATH"], LANG="C.UTF-8", LUKAS_FIXTURE="claw-swe-offline-v1",
                   FIXTURE_ROOT=str(repo), FIXTURE_INDEX="0", FIXTURE_PYTHON=sys.executable,
                   SWE_NETWORK_WHITELIST="off", LUKAS_CONTAINER_NETZ="0",
                   LUKAS_SWE_WIEDERHOL_MS="0", NODE_DISABLE_COMPILE_CACHE="1",
                   FIXTURE_FAULT=fault, CLAW_SINGLE_PASS="1", LUKAS_LOCAL_BASE_URL="https://openrouter.ai/api/v1",
                   NODE_OPTIONS="--import=" + (HERE / "offline-transport.mjs").as_uri())
        with patch.dict(os.environ, env, clear=True):
            for args in (["init","--quiet"], ["add","calc.py","test_calc.py"],
                         ["-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","-qm","fixture"]):
                subprocess.run(["git",*args],check=True,cwd=repo,timeout=10)
            adapter = get_adapter("lukas", model=MODEL, max_turns=6, timeout=100, reasoning_effort="xhigh")
            result = adapter.send_task("Use the fixture.", "test", "probe-0", task, "toy__toy-1")
        self.assertEqual(result.exit_code, 0)
        events = [json.loads(v) for v in (task / "transport.jsonl").read_text().splitlines()]
        attempts = [json.loads(v) for v in (task / "lukas/usage.jsonl").read_text().splitlines()]
        self.assertEqual(len([s for s in events if s.get("mock")]), len(attempts))
        self.assertEqual(result.usage["unpriced"], 1)
        self.assertNotIn("costUsd", result.usage)
        self.assertEqual(attempts[0]["status"], "error")
        self.assertIsNone(attempts[0]["costUsd"])
        return result, events, attempts

    def test_credit_stop_no_second_call_or_change(self):
        result, events, attempts = self.exercise("billing")
        self.assertEqual(result.finish_reason, "billing_blocked")
        self.assertEqual(len(attempts), 1)
        self.assertFalse(any("cat >" in s.get("command", "") for s in events))

    def test_transient_error_before_first_action_no_double_write(self):
        result, events, attempts = self.exercise("unavailable")
        self.assertTrue(result.success)
        self.assertEqual(len(attempts), 4)
        self.assertEqual(sum("cat >" in s.get("command", "") for s in events), 1)

    def test_shell_timeout_must_be_inside_the_worker(self):
        _, actions, _ = self.exercise("unavailable")
        self.assertTrue(all(s["insideTimeout"] for s in actions if "command" in s))


if __name__ == "__main__":
    unittest.main()
