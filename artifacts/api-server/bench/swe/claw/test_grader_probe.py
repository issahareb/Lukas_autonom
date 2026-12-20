# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Verify incident recovery using local output from a disposable fixture."""
import tempfile
from pathlib import Path
from types import SimpleNamespace
import unittest

from grader_probe import confirm_output, recover_report
from sealed_patch import Problem, encode, read_json, sha

IID = "test__fixture-47"
PATCH = "diff --git a/calc b/calc\n+repaired\n"
SPEC = SimpleNamespace(instance_id=IID, eval_script="script\n")
LOG = b">>>>> Start Test Output\nPASSED synthetic\n>>>>> End Test Output\n"


class Recovery(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = Path(tmp.name)
        self.stamp = {"instance_id": IID, "patch_sha256": sha(PATCH.encode()),
                      "script_sha256": sha(SPEC.eval_script.encode())}
        self.prediction = {"instance_id": IID, "model_patch": PATCH}
        self.called = 0
        (self.directory / "patch.diff").write_text(PATCH)
        (self.directory / "eval.sh").write_text(SPEC.eval_script)
        (self.directory / "test_output.txt").write_bytes(LOG)

    def evaluate(self, *, test_spec, prediction, test_log_path, include_tests_status):
        self.called += 1
        self.assertIs(test_spec, SPEC)
        self.assertEqual(prediction, self.prediction)
        self.assertEqual(Path(test_log_path).read_bytes(), LOG)
        self.assertIs(include_tests_status, True)
        return {IID: {"resolved": False, "patch_successfully_applied": True}}

    def recover(self):
        return recover_report(self.directory, self.stamp, SPEC, self.prediction, self.evaluate)

    def test_confirm_the_original_verdict_before_sealing_and_on_each_resume(self):
        from grader_probe import verify_report
        from sealed_patch import encode
        p = self.directory / "report.json"
        source = {IID: {"resolved": False, "patch_successfully_applied": True}}
        p.write_bytes(encode({IID:dict(source[IID], resolved=True)}))
        def verify():
            verify_report(self.directory, self.stamp, SPEC, self.prediction, self.evaluate)
        with self.assertRaises(Problem):
            verify()
        receipt = self.directory / "verified.json"
        self.assertFalse(receipt.exists())
        p.write_bytes(encode(source))
        verify()
        first = receipt.read_bytes()
        verify()
        self.assertEqual(receipt.read_bytes(), first)
        p.write_bytes(b"  " + encode(source))
        with self.assertRaises(Problem):
            verify()
        self.assertEqual(receipt.read_bytes(), first)

    def test_select_and_pin_the_complete_grader_configuration(self):
        from dataclasses import make_dataclass
        from grader_probe import freeze_spec, frozen_spec
        Spec = make_dataclass("Spec", ["instance_id", "eval_script", "instance_image_key", "FAIL_TO_PASS", "PASS_TO_PASS"])
        spec = Spec(IID, "script", "image", ["one"], ["two"])
        data = {"base_commit":"a" * 40, "problem_statement":"standalone"}
        contract = freeze_spec(self.directory, data, spec)
        self.assertEqual(frozen_spec(self.directory, IID, contract, Spec), spec)
        with self.assertRaises(Problem):
            frozen_spec(self.directory, IID, dict(contract, script_sha256="b" * 64), Spec)
        (self.directory / (IID + ".json")).write_bytes(b"{}")
        with self.assertRaises(Problem):
            frozen_spec(self.directory, IID, contract, Spec)

    def test_all_frozen_specs_are_opened_and_verified_before_any_inference(self):
        from dataclasses import make_dataclass
        from grader_probe import check_specs, freeze_spec
        Spec = make_dataclass("Spec", ["instance_id", "eval_script", "instance_image_key", "FAIL_TO_PASS", "PASS_TO_PASS"])
        ids = ["first", "last"]
        tasks = {iid: dict(freeze_spec(self.directory, {"base_commit":"a"*40, "problem_statement":iid},
                      Spec(iid, "script", "image", ["one"], ["two"])), grader="pinned") for iid in ids}
        receipt = check_specs(self.directory, tasks, "pinned", Spec)
        self.assertEqual(receipt, sha(encode(tasks)))
        for broken in ({}, dict(tasks, last=tasks["first"]), dict(tasks, last=dict(tasks["last"], grader="other")),
                       dict(tasks, last=dict(tasks["last"], script_sha256="b"*64))):
            with self.assertRaises(Problem):
                check_specs(self.directory, broken, "pinned", Spec)
        path = self.directory / "last.json"
        path.write_bytes(path.read_bytes()+b" ")
        with self.assertRaises(Problem):
            check_specs(self.directory, tasks, "pinned", Spec)
        path.unlink()
        with self.assertRaises(Problem):
            check_specs(self.directory, tasks, "pinned", Spec)

    def test_parser_scratch_uses_the_checked_evidence_filesystem(self):
        # /tmp may have a smaller quota than the mounted grading volume.
        from unittest.mock import patch
        with patch.object(tempfile, "tempdir", str(self.directory / "missing-temp-volume")):
            self.recover()
        self.assertFalse(read_json(self.directory / "report.json")[IID]["resolved"])
        self.assertFalse(any(p.is_dir() for p in self.directory.iterdir()))

    def test_only_parse_output_and_preserve_unresolved_verdict(self):
        self.recover()
        self.assertFalse(read_json(self.directory / "report.json")[IID]["resolved"])
        self.assertEqual(read_json(self.directory / "recovery.json")["output_sha256"], sha(LOG))
        with self.assertRaises(Problem):
            self.recover()
        self.assertEqual(self.called, 1)

    def test_no_test_launch_for_missing_truncated_or_timed_out_output(self):
        for log in (b"", LOG[:-20], LOG + b"Timeout error: 1800 seconds exceeded.", LOG[::-1]):
            (self.directory / "test_output.txt").write_bytes(log)
            with self.assertRaises(Problem):
                self.recover()
        self.assertEqual(self.called, 0)
        self.assertFalse((self.directory / "report.json").exists())

    def test_script_input_and_result_bound_to_exact_attempt(self):
        for key in ("eval.sh", "patch.diff"):
            f = self.directory / key
            before = f.read_bytes()
            f.write_bytes(before + b" ")
            with self.assertRaises(Problem):
                self.recover()
            f.write_bytes(before)
        self.stamp["instance_id"] = "alien-2"
        with self.assertRaises(Problem):
            self.recover()
        self.assertEqual(self.called, 0)

    def test_do_not_turn_failed_application_into_a_normal_grade(self):
        with self.assertRaises(Problem):
            recover_report(self.directory, self.stamp, SPEC, self.prediction,
                           lambda **kw: {IID: dict(resolved=False, patch_successfully_applied=False)})
        self.assertFalse((self.directory / "report.json").exists())

    def test_no_overwriting_corrupt_prior_verdict(self):
        (self.directory / "report.json").write_bytes(b'{"broken":')
        with self.assertRaises(Problem):
            self.recover()
        self.assertEqual(self.called, 0)


if __name__ == "__main__":
    unittest.main()
