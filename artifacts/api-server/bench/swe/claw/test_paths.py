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
  run_eval.py)
    echo "verify ${!#}" >> "$LOG"
    if [[ "${MISSING_REPORT:-}" != 1 ]]; then
      folder="$SWEBENCH_WORK_DIR/logs/run_evaluation/test/local/${!#}"
      mkdir -p "$folder"
      printf '{"%s":{"resolved":false}}' "${!#}" > "$folder/report.json"
    fi ;;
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
        self.assertEqual(json.loads((self.root / "test.json").read_text())["quote"], 0)
        self.invoke()
        self.assertEqual(self.calls.read_text().splitlines(), expected)

    def test_fixed_plan_or_grader_reservation_blocks_all_shell_paths(self):
        for marker in (self.bench / "artifacts/test/contract.json",
                       self.bench / "artifacts/test/.guard.lock",
                       self.work / ".frozen-test/.lukas-plan"):
            for flag in ("0", "1"):
                with self.subTest(path=marker.name, mode=flag):
                    marker.parent.mkdir(parents=True, exist_ok=True)
                    marker.write_bytes(b"reserved")
                    self.env.update(CLAW_SINGLE_PASS=flag, CLAW_LEGACY_RETRY="1")
                    self.invoke()
                    self.assertFalse(self.calls.exists())
                    self.assertEqual(marker.read_bytes(), b"reserved")
                    marker.unlink()
                    marker.parent.rmdir()

    def test_existing_request_or_timeout_requires_explicit_historical_mode(self):
        self.env.pop("CLAW_SINGLE_PASS")
        for marker in ("state.jsonl", "predictions.jsonl", "one/dispatch.json"):
            path = self.bench / "artifacts/test" / marker
            path.parent.mkdir(parents=True, exist_ok=True)
            path.touch()
            self.invoke()
            self.assertFalse(self.calls.exists())

    def test_run_pass_requires_explicit_resume_before_checking_for_work(self):
        self.env.pop("CLAW_SINGLE_PASS")
        self.env["DURCHGAENGE"] = "0"
        for filename in ("verified_mini_50.txt", "multilingual_300_instances.txt"):
            path = self.bench / "config" / filename
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(filename + "\n")
        result = subprocess.run(["bash", Path(__file__).with_name("run-pass.sh")], env=self.env,
                                cwd=self.root, timeout=5, capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn("CLAW_LEGACY_RETRY", result.stderr)
        self.assertFalse(self.calls.exists())

    def test_invalid_multilingual_and_new_english_switches(self):
        self.env.update(CLAW_DATASET="bad")
        self.invoke()
        self.assertFalse(self.calls.exists())

    def test_explicit_legacy_mode_cannot_reopen_a_single_pass(self):
        self.env.pop("CLAW_SINGLE_PASS")
        self.env.update(MISSING_REPORT="1")
        self.invoke(status=1)
        first = ["test__first-1", "verify test__first-1"]
        self.assertEqual(self.calls.read_text().splitlines(), first)
        self.env.update(CLAW_LEGACY_RETRY="1", CLAW_SINGLE_PASS="0")
        self.invoke()
        self.assertEqual(self.calls.read_text().splitlines(), first)
        (self.bench / "artifacts/test").rename(self.root / "copy")
        self.invoke()
        self.assertEqual(self.calls.read_text().splitlines(), first)

    def test_legacy_only_with_deliberate_choice_and_no_final_attempt(self):
        self.env.update(CLAW_SINGLE_PASS="0")
        self.invoke()
        self.assertFalse(self.calls.exists())
        self.env.update(CLAW_LEGACY_RETRY="1", CLAW_DATASET="multilingual", CLAW_BATCH_SIZE="1")
        self.invoke(status=0)
        expected = ["test__first-1", "verify test__first-1", "test__second-2", "verify test__second-2"]
        self.assertEqual(self.calls.read_text().splitlines(), expected)
        self.invoke(status=0)
        self.assertEqual(self.calls.read_text().splitlines(), expected)

    def test_held_lock_and_broken_symlink_are_not_free_slots(self):
        import fcntl
        path = self.bench / "artifacts/test"
        path.mkdir(parents=True)
        self.env.update(CLAW_SINGLE_PASS="0", CLAW_LEGACY_RETRY="1")
        fd = os.open(path, os.O_RDONLY)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.invoke()
        finally:
            os.close(fd)
        (path / "contract.json").symlink_to(self.root / "absent")
        self.invoke()
        self.assertFalse(self.calls.exists())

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
