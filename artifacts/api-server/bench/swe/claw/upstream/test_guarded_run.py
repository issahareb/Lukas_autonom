# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Integrated fault matrix using the installed upstream prediction and diff functions only."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import fixed
import run_receipts
from guarded_infer import MODEL
from sealed_patch import Problem, encode, sha, safe_write
from test_pilot import receipt
from test_sealed_patch import collect, result, REF, PATCH
from sealed_patch import capture


class Workflow(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        iid = "toy__fiction-1"
        self.iid = iid
        self.root = base / "artifacts"
        self.root.mkdir()
        self.task = self.root / iid
        self.work = base / "work"
        self.work.mkdir()
        self.key = sha(b"synthetic plan")
        run_receipts.bind(self.work, self.key)
        self.spec = self.work / (iid + ".json")
        safe_write(self.spec, b"frozen specification")
        self.report = self.work / "logs/run_evaluation/a" / MODEL.replace("/", "__") / iid
        self.contract = dict(instance_id=iid, base_commit=REF, image_id="sha256:" + "1"*64,
                             script_sha256=sha(b"original"), spec_sha256=sha(b"frozen specification"),
                             split="verified")
        self.sent, self.graded, self.restored = 0, 0, 0
        self.outage = False
        self.unknown = False
        for stub in (patch("fixed.capacity"), patch("fixed.check_image", return_value=self.contract["image_id"])):
            self.addCleanup(stub.stop)
            stub.start()

    def invoke(self, instance, run, image, multilingual, *, credential, reserve_dispatch):
        self.assertEqual(credential, "synthetic-only")
        self.task.mkdir()
        keys = dict(instance_id=self.iid, run_id=run, base_commit=REF)
        safe_write(self.task / "intent.json", encode(dict(keys, synthetic=False, model=MODEL, effort="xhigh", image=image)))
        safe_write(self.task / "prompt.txt", b"sample")
        safe_write(self.task / "container.json", encode(dict(id="0" * 64)))
        data = encode(dict(keys, prompt_sha256=sha(b"sample")))
        reserve_dispatch(data)
        safe_write(self.task / "dispatch.json", data)
        self.sent += 1
        self.assertEqual(self.sent, 1)
        (self.task / "lukas").mkdir()
        row = receipt()
        safe_write(self.task / "lukas/usage.jsonl", encode(row))
        safe_write(self.task / "worker.json", encode(dict(exit_code=0, finish="stop", usage=fixed.account([row]))))
        if self.unknown:
            raise OSError("collector stopped")
        self.capture(self.task, self.contract)

    def capture(self, task, contract):
        from claw_swebench.patch import clean_patch, is_empty_patch
        capture(task, self.iid, REF, collect,
                lambda cmd, timeout=300: result(0, PATCH if "--no-color" in cmd else ""),
                clean_patch, is_empty_patch)

    def grade(self, python, work, mode, job):
        self.assertEqual(job["prediction"]["model_patch"], PATCH)
        if mode == "grade":
            self.assertEqual(job["marker"], str(self.task / "grading.json"))
            if self.outage == "setup":
                raise Problem("grader setup unavailable")
            run_receipts.reserve(self.work, job["plan_sha256"], self.task, "grading", encode(job["expected"]))
            safe_write(Path(job["marker"]), encode(job["expected"]))
            self.graded += 1
            self.report.mkdir(parents=True)
            safe_write(self.report / "patch.diff", PATCH.encode())
            safe_write(self.report / "eval.sh", b"original")
            if self.outage == "hard":
                raise OSError("worker stopped")
            safe_write(self.report / "test_output.txt", b">>>>> Start Test Output\nfailed\n>>>>> End Test Output\n")
            if self.outage:
                raise Problem("grade worker returned without its report")
        else:
            self.restored += 1
            self.assertEqual(mode, "recover")
        safe_write(self.report / "report.json", encode({self.iid:dict(resolved=False, patch_successfully_applied=True)}))

    def advance(self, action):
        return fixed.execute_task(action=action, root=self.root, work=self.work,
            python=None, run="a", specdir=self.work, selection=[self.iid], plan_sha256=self.key,
            instance=dict(instance_id=self.iid, base_commit=REF), task=self.contract,
            key="synthetic-only" if action=="continue" else None, invoke=self.invoke,
            collector=self.capture, call_grader=self.grade)

    def test_partial_agent_restore_does_not_repeat_a_worker(self):
        self.unknown = True
        with self.assertRaises(OSError):
            self.advance("continue")
        self.task.rename(self.root / "private-original")
        for action in ("continue", "recover"):
            with self.assertRaises(Problem):
                self.advance(action)
        self.assertFalse(self.task.exists())
        self.assertEqual((self.sent, self.graded), (1, 0))

    def test_older_agent_and_log_snapshots_do_not_repeat_a_grade(self):
        self.advance("continue")
        (self.task / "grading.json").rename(self.root / "saved")
        self.report.rename(self.root / "original")
        for action in ("continue", "recover"):
            with self.assertRaises(Problem):
                self.advance(action)
        self.assertFalse(self.report.exists())
        self.assertEqual((self.sent, self.graded), (1, 1))

    def test_changed_spec_halts_before_request_or_grade(self):
        self.spec.write_bytes(b"unexpected change")
        with self.assertRaisesRegex(Problem, "specification changed"):
            self.advance("continue")
        self.assertEqual((self.sent, self.graded, self.restored), (0, 0, 0))
        self.assertFalse(self.task.exists())

    def test_setup_failure_leaves_original_patch_ready_for_its_first_grade(self):
        self.outage = "setup"
        with self.assertRaisesRegex(Problem, "grader setup unavailable"):
            self.advance("continue")
        self.assertEqual((self.sent, self.graded, self.restored), (1, 0, 0))
        self.assertFalse((self.task / "grading.json").exists())
        self.outage = False
        self.assertFalse(self.advance("recover"))
        self.assertFalse(self.advance("recover"))
        self.assertEqual((self.sent, self.graded, self.restored), (1, 1, 0))

    def test_no_second_attempt_even_for_unresolved(self):
        self.assertTrue(self.advance("continue"))
        self.assertFalse(self.advance("continue"))
        self.assertFalse(self.advance("recover"))
        self.assertEqual((self.sent, self.graded, self.restored), (1, 1, 0))

    def test_grade_crash_after_complete_output_only_replays_parser(self):
        self.outage = True
        self.advance("continue")
        self.advance("recover")
        self.assertEqual((self.sent, self.graded, self.restored), (1, 1, 1))

    def test_interruption_before_first_patch_only_continues_the_collection(self):
        self.unknown = True
        with self.assertRaises(OSError):
            self.advance("continue")
        self.advance("recover")
        self.advance("continue")
        self.assertEqual((self.sent, self.graded, self.restored), (1, 1, 0))

    def test_grade_crash_with_ambiguous_test_state_stops(self):
        self.outage = "hard"
        with self.assertRaises(OSError):
            self.advance("continue")
        for action in ("continue", "recover"):
            with self.assertRaises(Problem):
                self.advance(action)
        self.assertEqual((self.sent, self.graded, self.restored), (1, 1, 0))

    def test_orphaned_prediction_blocks_model_even_without_a_task_folder(self):
        safe_write(self.root / "predictions.jsonl", encode(dict(instance_id=self.iid, model_patch=PATCH)))
        with self.assertRaises(Problem):
            self.advance("continue")
        self.assertEqual(self.sent, 0)

    def test_changed_script_or_patch_blocks_reuse(self):
        self.advance("continue")
        (self.report / "patch.diff").write_text("different")
        with self.assertRaises(Problem):
            self.advance("continue")
        self.assertEqual((self.sent, self.graded), (1, 1))

    def test_changed_cost_receipt_blocks_continuation(self):
        self.advance("continue")
        (self.task / "lukas/usage.jsonl").write_bytes(encode(receipt(costUsd=12.34)))
        with self.assertRaises(Problem):
            self.advance("continue")
        self.assertEqual((self.sent, self.graded), (1, 1))


if __name__ == "__main__":
    unittest.main()
