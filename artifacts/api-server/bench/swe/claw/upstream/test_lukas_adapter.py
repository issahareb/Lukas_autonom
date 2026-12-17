# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Offline tests for the Lukas adapter: registration, defaults, environment."""

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from claw_swebench.claws import CLAWS, get_adapter
from claw_swebench.claws.lukas import LukasAdapter
from claw_swebench.config import CLAW_DEFAULTS


class LukasAdapterTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.coder = Path(self.tmp.name) / "lukas-coder.mjs"
        self.coder.write_text("// stub\n")
        self.env = patch.dict(os.environ, {"LUKAS_CODER": str(self.coder)}, clear=False)
        self.env.start()
        for name in ("LUKAS_MODEL_CODE", "LUKAS_LOCAL_BASE_URL", "LUKAS_LOCAL_API_KEY",
                     "LUKAS_SWE_REASONING_EFFORT"):
            os.environ.pop(name, None)

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def run_task(self, adapter):
        """Runs send_task with subprocess.run stubbed; returns the coder's env."""
        seen = {}

        def fake_run(cmd, capture_output, env, timeout):
            seen.update(env)
            seen["_cmd"] = cmd
            out = b'[LUKAS RESULT] {"finish": "stop", "usage": {"prompt_tokens": 1}}\n'
            return subprocess.CompletedProcess(cmd, 0, out, b"")

        with patch("claw_swebench.claws.lukas.subprocess.run", fake_run):
            result = adapter.send_task("fix it", "a1", "c1", Path(self.tmp.name), "x__y-1")
        self.assertTrue(result.success)
        self.assertEqual(result.usage, {"prompt_tokens": 1})
        return seen

    def test_registered_with_leaderboard_budget(self):
        self.assertIs(CLAWS["lukas"], LukasAdapter)
        self.assertEqual(CLAW_DEFAULTS["lukas"]["timeout"], 3600)
        self.assertEqual(CLAW_DEFAULTS["lukas"]["max_turns"], 300)

    def test_reasoning_effort_reaches_the_coder(self):
        adapter = get_adapter("lukas", reasoning_effort="xhigh")
        self.assertEqual(adapter.reasoning_effort, "xhigh")
        self.assertEqual(self.run_task(adapter)["LUKAS_SWE_REASONING_EFFORT"], "xhigh")

    def test_no_effort_by_default(self):
        env = self.run_task(get_adapter("lukas"))
        self.assertNotIn("LUKAS_SWE_REASONING_EFFORT", env)

    def test_openrouter_slug_and_shared_variables(self):
        with patch.dict(os.environ, {"OPENROUTER_BASE_URL": "https://openrouter.ai/api/v1",
                                     "OPENROUTER_API_KEY": "k"}):
            env = self.run_task(get_adapter("lukas", model="deepseek/deepseek-v4.1-flash"))
        self.assertEqual(env["LUKAS_MODEL_CODE"], "local:deepseek/deepseek-v4.1-flash")
        self.assertEqual(env["LUKAS_LOCAL_BASE_URL"], "https://openrouter.ai/api/v1")
        self.assertEqual(env["LUKAS_LOCAL_API_KEY"], "k")

    def test_explicit_settings_win(self):
        with patch.dict(os.environ, {"LUKAS_MODEL_CODE": "openai:m",
                                     "LUKAS_LOCAL_BASE_URL": "https://example.test/v1",
                                     "OPENROUTER_BASE_URL": "https://openrouter.ai/api/v1"}):
            env = self.run_task(get_adapter("lukas", model="deepseek/deepseek-v4.1-flash"))
            self.assertEqual(env["LUKAS_MODEL_CODE"], "openai:m")
            self.assertEqual(env["LUKAS_LOCAL_BASE_URL"], "https://example.test/v1")
            env = self.run_task(get_adapter("lukas", model="local:other/model"))
            self.assertEqual(env["LUKAS_MODEL_CODE"], "local:other/model")

    def test_turn_budget_and_timeout_are_passed(self):
        cmd = self.run_task(get_adapter("lukas", timeout=600, max_turns=50))["_cmd"]
        self.assertEqual(cmd[cmd.index("--timeout") + 1], "540")
        self.assertEqual(cmd[cmd.index("--max-turns") + 1], "50")

    def test_missing_bundle_names_the_setup_step(self):
        os.environ["LUKAS_CODER"] = str(Path(self.tmp.name) / "missing.mjs")
        with self.assertRaisesRegex(FileNotFoundError, "lukas/setup.sh"):
            get_adapter("lukas")


if __name__ == "__main__":
    unittest.main()
