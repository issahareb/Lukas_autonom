# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Verify incident recovery using local output from a disposable fixture."""
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import run_receipts
from grader_probe import (confirm_output, confirm_runtime, daemon_key, evaluate_once,
                          recover_report, runtime_receipt)
from guarded_infer import MODEL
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


class RuntimeChecks(unittest.TestCase):
    """No daemon, network, datasets or optional SDK installation required."""
    def setUp(self):
        self.info = dict(ID="one", ServerVersion="example", OSType="linux",
                         Architecture="x86_64", DockerRootDir="/private/docker")
        self.client = Mock()
        self.client.info.return_value = self.info
        self.client.ping.return_value = True
        self.client.containers.list.return_value = [SimpleNamespace(attrs={"Names": ["/unrelated"]})]
        self.ids = {"first": "sha256:" + "a" * 64, "last": "sha256:" + "b" * 64}
        self.client.images.get.side_effect = lambda name: SimpleNamespace(id=self.ids[name])
        self.specs = {
            iid: SimpleNamespace(instance_id=iid, instance_image_key=iid,
                                 get_instance_container_name=lambda run, key=iid: key + "." + run)
            for iid in self.ids
        }
        self.tasks = {iid: dict(image_id=image) for iid, image in self.ids.items()}
        self.job = dict(run="admission", daemon=daemon_key(self.info))
        version = patch("grader_probe.importlib.metadata.version", return_value="1.0")
        self.installed = version.start()
        self.addCleanup(version.stop)

    def probe(self):
        return runtime_receipt(self.client, self.job, self.specs)

    def test_read_only_probe_binds_all_images_and_ignores_unrelated_activity(self):
        original = self.probe()
        confirm_runtime(original, self.tasks, original["runtime"])
        self.client.containers.list.assert_called_once_with(all=True, sparse=True)
        self.assertEqual(self.client.images.get.call_count, 2)
        self.client.images.pull.assert_not_called()
        self.client.containers.run.assert_not_called()
        self.info.update(Containers=4, Images=12)
        self.assertEqual(original, self.probe())
        self.assertEqual(set(original), {"images", "runtime"})
        self.assertTrue(all(len(item) == 64 for item in original.values()))

    def test_offline_or_mismatched_daemon_holds_before_image_checks(self):
        self.client.ping.return_value = False
        with self.assertRaises(Problem):
            self.probe()
        self.client.ping.return_value = True
        for key in self.info:
            for value in ("", None, "different"):
                with self.subTest(key=key, value=value), self.assertRaises(Problem):
                    self.client.info.return_value = {**self.info, key: value}
                    self.probe()
        self.client.images.get.assert_not_called()

    def test_stopped_container_collisions_and_unknown_names_block(self):
        for attrs in ({"Names": ["/alias", "/last.admission"]}, {"Names": []}, {}, {"Names": [None]}):
            self.client.containers.list.return_value = [SimpleNamespace(attrs=attrs)]
            with self.subTest(attrs=attrs), self.assertRaises(Problem):
                self.probe()

    def test_late_image_change_or_package_drift_blocks_batch(self):
        original = self.probe()["runtime"]
        self.installed.return_value = "1.1"
        with self.assertRaises(Problem):
            confirm_runtime(self.probe(), self.tasks, original)
        self.installed.return_value = "1.0"
        for image in ("sha256:" + "f" * 64, "mutable", None):
            self.ids["last"] = image
            with self.subTest(image=image), self.assertRaises(Problem):
                confirm_runtime(self.probe(), self.tasks, original)

    def test_failed_setup_preserves_first_grade_but_handoff_cannot_repeat(self):
        with tempfile.TemporaryDirectory() as tmp:
            marker = Path(tmp).resolve() / "first" / "grading.json"
            marker.parent.mkdir()
            specs = Path(tmp).resolve() / "specs"
            specs.mkdir()
            run_receipts.bind(specs, "a" * 64)
            task = dict(self.tasks["first"], instance_id="first", patch_sha256=sha(PATCH.encode()))
            prediction = dict(instance_id="first", model_name_or_path=MODEL, model_patch=PATCH)
            job = dict(self.job, expected=task, prediction=prediction, runtime=self.probe()["runtime"],
                       marker=str(marker), specs=str(specs), plan_sha256="a" * 64)
            runner = Mock(side_effect=RuntimeError("Interrupted after handoff"))
            modules = {
                "docker": SimpleNamespace(from_env=lambda: self.client),
                "swebench.harness.run_evaluation": SimpleNamespace(run_instance=runner),
            }
            with patch.dict(sys.modules, modules):
                self.client.ping.return_value = False
                with self.assertRaises(Problem):
                    evaluate_once(job, self.specs["first"])
                self.assertFalse(marker.exists())
                self.assertFalse(run_receipts.witness(specs, "first", "grading").exists())
                runner.assert_not_called()
                self.client.ping.return_value = True
                with self.assertRaisesRegex(RuntimeError, "after handoff"):
                    evaluate_once(job, self.specs["first"])
                self.assertEqual(read_json(marker, marker.parent), task)
                marker.rename(marker.with_suffix(".preserved"))
                with self.assertRaises(FileExistsError):
                    evaluate_once(job, self.specs["first"])
                runner.assert_called_once()
                self.assertEqual(self.client.close.call_count, 3)


if __name__ == "__main__":
    unittest.main()
