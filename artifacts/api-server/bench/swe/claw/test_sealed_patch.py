# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Fault-inject Git/runner failures at the last collection boundary. No Docker or provider."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest

from sealed_patch import capture, checkpoint, Problem, safe_write, read_json

REF = "1" * 40
PATCH = "diff --git a/calc b/calc\n--- a/calc\n+++ b/calc\n@@ -1 +1 @@\n-ß\n+é\n"
RAW = PATCH + "diff --git a/fixture b/fixture\n+setup\n"


def collect(ws, base):
    # The pinned workspace warns on a nonzero add and returns "" on diff failure.
    ws.run_in_container("cd /testbed && git add -A")
    ws.run_in_container("cd /testbed && for f in $(git diff --cached --name-only); do :; done")
    r = ws.run_in_container(f"cd /testbed && git diff --no-color --cached {base}", timeout=60)
    return r.stdout if r.exit_code == 0 else ""


def result(code=0, text="", error=""):
    return SimpleNamespace(stdout=text, stderr=error, exit_code=code)


class Collector(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.commands = []

    def perform(self, run, **kw):
        def execute(cmd, timeout=300):
            self.commands.append(cmd)
            return run(len(self.commands), cmd)
        return capture(self.root, "sample__sample-73", REF, collect, execute,
                       lambda data: data.split("diff --git a/fixture")[0], lambda s: not s, **kw)

    def test_upstream_empty_on_collection_failure_is_not_an_empty_solution(self):
        broken = lambda *a, **k: result(1, error="fatal: not a repository")
        self.assertEqual(collect(SimpleNamespace(run_in_container=broken), REF), "")
        with self.assertRaises(Problem):
            self.perform(broken)
        self.assertFalse((self.root / "capture.json").exists())
        self.assertEqual(len(self.commands), 1)

    def test_timeout_and_startup_pressure_recover_the_same_diff(self):
        for slot in (1, 2, 3):
            with self.subTest(slot=slot), TemporaryDirectory() as name:
                self.root = Path(name)
                self.commands = []
                recoveries = []
                def run(i, cmd):
                    if i == slot:
                        return result(128, error="unable to start container process: resource temporarily unavailable")
                    return result(0, RAW if "--no-color" in cmd else "")
                self.assertEqual(self.perform(run, recover=lambda: recoveries.append(True)), RAW)
                self.assertEqual(recoveries, [True])
                proof = checkpoint(self.root, "sample__sample-73", REF)
                self.assertEqual((proof["raw"], proof["cleaned"]), (RAW, PATCH))
                self.assertEqual(proof["recovered_commands"], 1)
                self.assertEqual(len(self.commands), 4)

    def test_timeout_retries_the_read_only_diff_once(self):
        def run(i, cmd):
            if i == 3:
                return result(-1, error="TIMEOUT")
            return result(0, RAW if "--no-color" in cmd else "")
        self.assertEqual(self.perform(run), RAW)
        self.assertEqual(self.commands[2], self.commands[3])

    def test_persistent_start_failure_is_bounded_and_unsealed(self):
        with self.assertRaises(Problem):
            self.perform(lambda *a: result(126, error="resource temporarily unavailable"))
        self.assertLessEqual(len(self.commands), 3)
        self.assertFalse((self.root / "capture.json").exists())

    def test_empty_clean_patch_is_explicit(self):
        self.assertEqual(self.perform(lambda *a: result()), "")
        self.assertTrue(checkpoint(self.root, "sample__sample-73", REF)["empty"])

    def test_cannot_mix_id_or_base_or_corrupt_saved_bytes(self):
        self.perform(lambda n, cmd: result(0, RAW if n == 3 else ""))
        path = self.root / "capture.json"
        original = path.read_bytes()
        for identity, base in (("other", REF), ("sample__sample-73", "2" * 40)):
            with self.assertRaises(Problem):
                checkpoint(self.root, identity, base)
        with self.assertRaises(FileExistsError):
            safe_write(path, b"wrong")
        self.assertEqual(path.read_bytes(), original)
        path.write_bytes(original.replace(b"+setup", b"+mutated"))
        with self.assertRaises(Problem):
            checkpoint(self.root, "sample__sample-73", REF)

    def test_link_duplicate_and_nonfinite_records_fail_closed(self):
        safe_write(self.root / "z", b'{"ok":1}')
        self.assertEqual((self.root / "z").stat().st_mode & 0o777, 0o600)
        (self.root / "l").symlink_to(self.root / "z")
        with self.assertRaises(Problem):
            read_json(self.root / "l")
        for i, bad in enumerate(('{"x":3,"x":1}', '{"cost":NaN}', '{"cost":1e999}')):
            f = self.root / str(i)
            f.write_text(bad)
            with self.assertRaises(Problem):
                read_json(f)

    def test_silent_fallback_or_wrong_git_stage_is_refused(self):
        for operation in (lambda w, b: "", lambda w, b: w.run_in_container("echo different")):
            with self.assertRaises(Problem):
                capture(self.root, "toy", REF, operation, lambda *a, **k: result(),
                        lambda data: data, lambda s: not s)


if __name__ == "__main__":
    unittest.main()
