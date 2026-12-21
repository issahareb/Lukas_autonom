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
            result = adapter.send_task("fix it", "a1", "c1", Path(tempfile.mkdtemp(dir=self.tmp.name)), "x__y-1")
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

    def test_local_route_drops_ambient_credentials_and_network_configuration(self):
        with patch.dict(os.environ, {
            "LUKAS_LOCAL_BASE_URL": "http://127.0.0.1:11434/v1",
            "OPENROUTER_API_KEY": "unrelated",
            "OPENAI_API_KEY": "unrelated",
            "ANTHROPIC_API_KEY": "unrelated",
            "DATABASE_URL": "unrelated",
            "EXAMPLE_UNACCOUNTED": "unrelated",
            "NODE_OPTIONS": "unrelated",
            "HTTPS_PROXY": "unrelated",
            "LUKAS_SWE_MAX_OUTPUT": "8192",
        }):
            adapter = get_adapter("lukas", model="local:test")
            env = self.run_task(adapter)
            self.assertNotIn("unrelated", env.values())
            self.assertNotIn("LUKAS_LOCAL_API_KEY", env)
            self.assertEqual(env["LUKAS_LOCAL_BASE_URL"], "http://127.0.0.1:11434/v1")
            self.assertEqual(env["LUKAS_SWE_MAX_OUTPUT"], "8192")
            with patch("claw_swebench.config.NETWORK_WHITELIST", "off"):
                self.assertEqual(adapter.container_run_args("fake"), ["--network", "none"])
            with patch("claw_swebench.config.NETWORK_WHITELIST", "openrouter.ai"):
                self.assertEqual(adapter.container_run_args("fake"), [])

    def test_shared_provider_credential_is_never_rebound_to_another_url(self):
        with patch.dict(os.environ, {
            "OPENROUTER_BASE_URL":"https://example.test/v1",
            "OPENROUTER_API_KEY": "unrelated",
        }):
            env = self.run_task(get_adapter("lukas",model="local:test"))
            self.assertNotIn("unrelated", env.values())

    def test_only_the_requested_credential_is_present_and_process_output_is_filtered(self):
        adapter = get_adapter("lukas", model="local:test")
        sentinel = "fake-coder-formal-credential"
        root = Path(self.tmp.name)
        def run(cmd, capture_output, env, timeout):
            self.assertNotIn("other-provider", env.values())
            self.assertEqual(env["LUKAS_LOCAL_API_KEY"], sentinel)
            self.assertNotIn(sentinel, " ".join(cmd))
            stdout = (sentinel + '\n[LUKAS RESULT] {"finish":"stop","usage":{}}\n').encode()
            return subprocess.CompletedProcess(cmd, 0, stdout, sentinel.encode())
        with patch.dict(os.environ, {"LUKAS_LOCAL_BASE_URL": "http://127.0.0.1:11434/v1",
                                     "LUKAS_LOCAL_API_KEY": sentinel, "OPENROUTER_API_KEY":"other-provider"}), \
                patch("claw_swebench.claws.lukas.subprocess.run",run):
            self.assertTrue(adapter.send_task("fix","a","c",root,"x__y-1").success)
            for log in root.glob("*.log"):
                self.assertNotIn(sentinel, log.read_text())

    def test_guarded_credential_does_not_inherit_the_model_or_url_from_another_provider(self):
        adapter = get_adapter("lukas", model="local:test")
        adapter._host_credential = "guarded-secret"
        with patch.dict(os.environ, {"OPENROUTER_API_KEY": "spare", "LUKAS_LOCAL_API_KEY": "spare",
                                     "LUKAS_LOCAL_BASE_URL": "https://example.test/v1"}):
            env=self.run_task(adapter)
            self.assertEqual(env["LUKAS_LOCAL_API_KEY"], "guarded-secret")
            self.assertEqual(env["LUKAS_LOCAL_BASE_URL"], "https://openrouter.ai/api/v1")
            self.assertEqual(env["CLAW_SINGLE_PASS"], "1")
            self.assertNotIn("spare", env.values())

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

    def test_corrupted_or_conflicting_exit_summaries_cannot_report_success(self):
        for index, (code, response) in enumerate((
            (78, b'[LUKAS RESULT] {"finish":"stop"}\n'),
            (0, b'[LUKAS RESULT] {"finish":"stop"}\n[LUKAS RESULT] {"finish":"stop"}\n'),
            (0, b'[LUKAS RESULT] {"finish":"error","finish":"stop"}\n'),
            (0, b'[LUKAS RESULT] []\n'),
            (0, b'[LUKAS RESULT] {"finish":"stop"}\n[LUKAS RESULT] {broken}\n'),
        )):
            with self.subTest(index=index), patch("claw_swebench.claws.lukas.subprocess.run",
                    return_value=subprocess.CompletedProcess([], code, response, b"")):
                root = Path(self.tmp.name) / str(index)
                result = get_adapter("lukas").send_task("task", "a", "c", root, "x__y-1")
                self.assertFalse(result.success)
                self.assertNotEqual(result.finish_reason, "stop")

    def test_repeated_dispatch_refuses_to_replace_prior_evidence(self):
        adapter = get_adapter("lukas")
        root = Path(self.tmp.name)
        (root / "lukas").mkdir()
        (root / "lukas/prompt.txt").write_text("first prompt")
        with patch("claw_swebench.claws.lukas.subprocess.run") as stub:
            with self.assertRaises(FileExistsError):
                adapter.send_task("second prompt", "a", "c", root, "x__y-1")
            stub.assert_not_called()
        self.assertEqual((root / "lukas/prompt.txt").read_text(), "first prompt")

    def test_raw_upstream_entry_cannot_overwrite_a_guarded_attempt(self):
        adapter = get_adapter("lukas")
        run = Path(self.tmp.name) / "run"
        task = run / "x__y-1"
        (task / "lukas").mkdir(parents=True)
        with patch.dict(os.environ, {"CLAW_SINGLE_PASS": "0", "CLAW_LEGACY_RETRY": "1"}), \
                patch("claw_swebench.claws.lukas.subprocess.run") as stub:
            for path in (run / ".guard.lock", run / "contract.json", run / ".shell-pass",
                         task / "intent.json", task / "dispatch.json"):
                path.touch()
                with self.subTest(path=path.name), self.assertRaises(FileExistsError):
                    adapter.send_task("another prompt", "a", "c", task, task.name)
                path.unlink()
            stub.assert_not_called()
        self.assertEqual(list(task.glob("legacy-retry-*")), [])

    def test_missing_bundle_names_the_setup_step(self):
        os.environ["LUKAS_CODER"] = str(Path(self.tmp.name) / "missing.mjs")
        with self.assertRaisesRegex(FileNotFoundError, "lukas/setup.sh"):
            get_adapter("lukas")


if __name__ == "__main__":
    unittest.main()
