# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Synthetic files only. No inference, containers, network or task execution."""
import hashlib
import json
import os
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

from evidence import collect


class Evidence(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="proof with spaces ")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.task = "django__sample-1"
        self.ids = self.root / "ids.txt"
        self.ids.write_text(self.task + "\n")
        self.output = self.root / "proof.zip"
        run = self.root / "artifacts/test"
        self.agent = run / self.task / "lukas"
        self.agent.mkdir(parents=True)
        self.patch = self.agent.parent / "git.patch"
        self.patch.write_text("test-only\n")
        self.attempts = run / "state.jsonl"
        self.attempts.write_text(json.dumps(dict(instance_id=self.task, model="fixture", run_id="test", state="patch_collected", patch_empty=False)) + "\n")
        (run / "predictions.jsonl").write_text(json.dumps(dict(
            instance_id=self.task, model_patch=self.patch.read_text(), model_name_or_path="fixture")))
        (self.agent / "transcript.jsonl").write_text('{"runde":1,"model":"local:fixture","requestedEffort":"xhigh"}\n')
        (self.agent / "result.json").write_text('{"reasoningEffort":"xhigh"}')
        (self.agent / "ignored.txt").write_text("private")
        self.report = self.root / "logs/run_evaluation/test/fixture" / self.task / "report.json"
        self.report.parent.mkdir(parents=True)
        self.report.write_text(json.dumps({self.task: {"resolved": True}}))

    def pack(self):
        return collect("test", self.ids, self.root, self.root, self.output, "xhigh")

    def reject(self):
        with self.assertRaises((ValueError, KeyError)):
            self.pack()
        self.assertFalse(self.output.exists())

    def test_archiver_and_status_never_accept_contradictory_evidence(self):
        from lite_status import status
        from unittest.mock import patch
        for data in ({self.task: {"resolved": True}, "other": {}},
                     {self.task: {"resolved": True, "patch_successfully_applied": "false"}},
                     {self.task: {"resolved": True, "tests_status": {"PASS_TO_PASS": {"failure": ["t"]}}}},
                     {self.task: {"resolved": True, "synthetic": True}}):
            self.report.write_text(json.dumps(data))
            with self.subTest(data=data), patch("lite_status.RUNS", {"test": 1}):
                self.assertEqual(status(self.root, self.root, self.root)["runs"]["test"]["valid_reports"], 0)
                self.reject()

    def test_rehearsed_or_guarded_runs_cannot_be_relabelled(self):
        for path in (self.agent.parent / "dispatch.json", self.agent.parents[1] / "contract.json",
                     self.root / ".frozen-test", self.report.parent / ".synthetic"):
            path.touch()
            with self.subTest(file=path.name):
                self.reject()
            path.unlink()

    def test_hashes_and_allowlist(self):
        self.assertEqual(self.pack()["solved"], 1)
        self.assertEqual(os.stat(self.output).st_mode & 0o077, 0)
        with ZipFile(self.output) as bundle:
            sums = json.loads(bundle.read("manifest.json"))["sha256"]
            self.assertEqual(len(sums), 7)
            self.assertNotIn("ignored.txt", "".join(bundle.namelist()))
            for path, digest in sums.items():
                self.assertEqual(hashlib.sha256(bundle.read(path)).hexdigest(), digest)
        with self.assertRaises(FileExistsError):
            self.pack()
        self.assertTrue(self.output.is_file())

    def test_never_accept_synthetic_data(self):
        self.report.write_text(json.dumps({self.task: {"resolved": True, "synthetic": True}}))
        self.reject()

    def test_no_retry_selection(self):
        self.attempts.write_text(self.attempts.read_text() * 2)
        self.reject()

    def test_missing_and_duplicate_report(self):
        self.report.unlink()
        self.reject()
        self.report.write_text(json.dumps({self.task: {"resolved": True}}))
        copy = self.root / "logs/run_evaluation/test/another" / self.task / "report.json"
        copy.parent.mkdir(parents=True)
        copy.write_bytes(self.report.read_bytes())
        self.reject()

    def test_protocol_and_integrity(self):
        self.patch.write_text("wrong patch")
        self.reject()
        self.patch.write_text("test-only\n")
        (self.agent / "result.json").write_text('{"reasoningEffort":"adaptive"}')
        self.reject()
        (self.agent / "result.json").write_text('{"reasoningEffort":"xhigh"}')
        (self.agent / "transcript.jsonl").write_text("")
        self.reject()

    def test_incomplete_or_redirected_transcript(self):
        for row in [
            {"runde": 0},
            {"model": "local:fixture", "requestedEffort": "high"},
            {"model": "local:other", "requestedEffort": "xhigh"},
        ]:
            (self.agent / "transcript.jsonl").write_text(json.dumps(row))
            self.reject()

    def test_keep_empty_failure(self):
        attempt = json.loads(self.attempts.read_text())
        self.attempts.write_text(json.dumps({**attempt, "state": "timeout", "patch_empty": True}))
        self.patch.write_text("")
        predictions = self.attempts.with_name("predictions.jsonl")
        predictions.write_text(json.dumps({**json.loads(predictions.read_text()), "model_patch": ""}))
        self.reject()
        self.report.write_text(json.dumps({self.task: {"resolved": False}}))
        manifest = self.pack()
        self.assertEqual((manifest["solved"], manifest["tasks"]), (0, 1))

    def test_no_unsafe_path(self):
        self.ids.write_text("../escape")
        self.reject()
        self.ids.write_text(self.task)
        self.patch.unlink()
        self.patch.symlink_to(self.ids)
        self.reject()


if __name__ == "__main__":
    unittest.main()
