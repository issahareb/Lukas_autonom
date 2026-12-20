# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Exercise path resolution and the paid command's guards with local stubs only."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


class SinglePass(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="runner [space] ")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.bench = self.root / "upstream checkout"
        self.tasks = self.root / "task list"
        self.tasks.write_text("test__first-1\n\ntest__second-2")
        (self.bench / "lukas").mkdir(parents=True)
        (self.bench / "lukas/lukas-coder.mjs").write_text("throw Error('must never run')")
        self.work = self.root / "other work"
        self.calls = self.root / "calls"
        self.env = dict(PATH=str(self.root) + os.pathsep + os.defpath,
                        HOME=str(self.root), CLAW_ROOT=".", CLAW_SINGLE_PASS="1",
                        CLAW_BENCH=self.bench.name, CLAW_RESULTS=str(self.root),
                        SWEBENCH_WORK_DIR=self.work.name, BILDER_BEHALTEN="1",
                        STAPEL="1", LOG=str(self.calls))
        self.stub("docker", '[[ "$*" == "image inspect "* ]] || exit 99; echo dummy')
        self.stub("swe-bench-env/bin/python", 'exit 99')
        self.stub("runner-env/bin/python", """
test "$PWD" = "$CLAW_BENCH"
test -f "$LUKAS_CODER"
test -d "$SWEBENCH_WORK_DIR"
case "$1" in
  run_infer.py)
    while [[ "$1" != "--instance_file" ]]; do shift; done
    cat "$2" >> "$LOG"
    ;;
  run_eval.py) echo "verify ${!#}" >> "$LOG" ;;
  *) exit 99 ;;
esac
""")

    def stub(self, name, content):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("#!/bin/bash\nset -eu\n" + content + "\n")
        path.chmod(0o700)

    def invoke(self, *args, status=2):
        result = subprocess.run(["bash", Path(__file__).resolve().with_name("run.sh"),
                                 "test", self.tasks.name, *args], env=self.env,
                                cwd=self.root, timeout=15, capture_output=True, text=True)
        self.assertEqual(result.returncode, status, result.stderr + result.stdout)

    def test_isolated_paths_and_id_reuse(self):
        self.invoke("--model", "local:fixture", "--max_turns", "1",
                    "--reasoning_effort", "xhigh", status=0)
        expected = ["test__first-1", "verify test__first-1", "test__second-2", "verify test__second-2"]
        self.assertEqual(self.calls.read_text().splitlines(), expected)
        self.assertIsNone(json.loads((self.root / "test.json").read_text())["quote"])
        self.invoke()
        self.assertEqual(self.calls.read_text().splitlines(), expected)

    def test_fail_before_artifacts(self):
        self.invoke("--run_id", "replace")
        self.invoke("--instance_file", "override")
        self.invoke("--model")
        self.invoke("--model", "local:one", "--model", "local:two")
        self.invoke("--reasoning_effort", "xhigh", "--reasoning_effort", "low")
        self.invoke("--reasoning_effort", "mistyped")
        self.invoke("--max_turns", "0")
        self.invoke("--max_turns", "30.5")
        self.invoke("--max_turns", "300", "--max_turns", "1")
        for bad in ["../bad\n", "   \n", "test__dup-1\ntest__dup-1\n"]:
            self.tasks.write_text(bad)
            self.invoke()
        self.assertFalse((self.bench / "artifacts/test").exists())
        self.assertFalse(self.calls.exists())

    def test_single_pass_never_uses_legacy_resume(self):
        path = Path(__file__).resolve().with_name("run-pass.sh")
        result = subprocess.run(["bash", path], env=self.env, cwd=self.root, timeout=5,
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn("may retry", result.stderr)
        self.assertFalse(self.calls.exists())

    def test_prior_official_reports_prevent_reuse(self):
        (self.work / "logs/run_evaluation/test").mkdir(parents=True)
        self.invoke()
        self.assertFalse(self.calls.exists())


if __name__ == "__main__":
    unittest.main()
