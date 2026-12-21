# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Offline benchmark evidence controls. No checkout, Docker, credentials or model required."""
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

from guarded_infer import MODEL
from sealed_patch import Problem, encode, sha
from pilot import LOCK, account, ledger, check_archive, grade, snapshot, empty_status


def receipt(*, number=0, **changes):
    return dict(dict(attemptId=str(number), model=MODEL, requestedEffort="xhigh",
                     turn=number, retry=1, phase="start", status="ok", reportedModel=MODEL[6:],
                     input=100, output=10, cacheRead=20, cacheWrite=0, costUsd=0.000012345,
                     frame=dict(model=MODEL[6:], effort="xhigh")), **changes)


class Controls(unittest.TestCase):
    def test_incomplete_worker_exposes_known_receipts_but_no_comparison(self):
        from pilot import inspect_task
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            (root / "id/lukas").mkdir(parents=True)
            (root / "id/lukas/usage.jsonl").write_bytes(encode(receipt()))
            row = inspect_task("id", "run", root / "id", root / "reports", None, None, False, lambda *_: None)
            self.assertEqual(row["status"], "incomplete")
            self.assertEqual(row["usage"]["knownCostUsd"], 0.000012345)
            self.assertIn("worker.json", row["missing"])

    def test_matching_verdict_with_conflicting_test_logs_never_passes(self):
        for category in ("FAIL_TO_PASS", "PASS_TO_PASS"):
            verdict = dict(resolved=True, patch_successfully_applied=True,
                           tests_status={category: dict(failure=["unresolved"])})
            with self.subTest(category=category), self.assertRaises(Problem):
                grade({"sample": verdict}, "sample", b"official test log", False)

    def test_summary_separates_prices_attempts_and_synthetic_evidence(self):
        from pilot import cost_summary
        good = account([receipt()])
        missing_cache = account([receipt(cacheRead=None)])
        unknown = account([receipt(costUsd=None)])
        selected = cost_summary([good, good], 2, 1, True, False)
        self.assertEqual(selected["reportedPerResolvedUsd"], 0.00002469)
        self.assertEqual(selected["referencePerResolvedUsd"], 0.00008424)
        self.assertIsNone(cost_summary([good, missing_cache], 2, 1, True, False)["referencePerResolvedUsd"])
        self.assertIsNone(cost_summary([good, unknown], 2, 1, True, False)["reportedPerResolvedUsd"])
        for complete, synthetic in ((True, True), (False, False)):
            held = cost_summary([good, good], 2, 1, complete, synthetic)
            self.assertIsNone(held["reportedPerResolvedUsd"])
            self.assertIsNone(held["referencePerResolvedUsd"])
        self.assertIsNone(cost_summary([], 2, 0, False, False)["knownCostUsd"])

    def test_idle_collection_needs_the_first_worker_result_and_matching_usage(self):
        from fixed import completed_workspace
        with tempfile.TemporaryDirectory() as name:
            folder = Path(name)
            (folder / "lukas").mkdir()
            keys = dict(instance_id="id", run_id="run", base_commit="d"*40)
            contract = dict(instance_id="id", base_commit=keys["base_commit"], rendered_sha256=sha(b"issue"))
            intent = dict(keys, model=MODEL, effort="xhigh")
            usage = account([receipt()])
            dispatch = dict(keys, prompt_sha256=sha(b"issue"))
            result = dict(finish="stop", usage=usage, reasoningEffort="xhigh")
            worker = dict(finish="stop", usage=usage, success=True, exit_code=0, timeout=False)
            (folder / "prompt.txt").write_bytes(b"issue")
            records = {
                "worker.json": worker, "dispatch.json": dispatch, "lukas/result.json": result,
                "lukas/transcript.jsonl": dict(runde=0, model=MODEL, requestedEffort="xhigh"),
                "lukas/usage.jsonl": receipt(),
            }
            for key, value in records.items():
                (folder / key).write_bytes(encode(value))
            completed_workspace(folder, contract, intent, "run")
            for key, replacement in [
                ("worker.json", dict(worker, success=False)),
                ("worker.json", dict(worker, timeout=True)),
                ("dispatch.json", dict(dispatch, run_id="another")),
                ("dispatch.json", dict(dispatch, prompt_sha256=sha(b"different"))),
                ("lukas/result.json", dict(result, reasoningEffort="medium")),
                ("lukas/transcript.jsonl", dict(records["lukas/transcript.jsonl"], runde=3)),
                ("lukas/usage.jsonl", receipt(output=11)),
            ]:
                with self.subTest(key=key):
                    (folder / key).write_bytes(encode(replacement))
                    with self.assertRaises(Problem):
                        completed_workspace(folder, contract, intent, "run")
                    (folder / key).write_bytes(encode(records[key]))
            (folder / "lukas/usage.jsonl").unlink()
            with self.assertRaises(Problem):
                completed_workspace(folder, contract, intent, "run")

    def test_partial_worker_error_remains_visible_without_a_submission(self):
        from pilot import inspect_task
        with tempfile.TemporaryDirectory() as name:
            folder = Path(name) / "id"
            (folder / "lukas").mkdir(parents=True)
            usage = receipt(status="error", input=None, output=None, costUsd=None)
            (folder / "lukas/usage.jsonl").write_bytes(encode(usage))
            (folder / "worker.json").write_bytes(encode(dict(finish="billing_blocked", usage=account([usage]))))
            report = inspect_task("id", "run", folder, Path(name) / "logs", None, None, False, lambda *_:None)
            self.assertEqual(report["status"], "incomplete")
            self.assertEqual(report["incident"], "billing_blocked")
            self.assertEqual(report["usage"]["unpriced"], 1)
            self.assertNotIn("costUsd", report["usage"])

    def test_interrupted_orchestrator_keeps_the_first_submission(self):
        from pilot import inspect_task
        from first_pass import bind_submission, verification
        with tempfile.TemporaryDirectory() as name:
            path = Path(name)
            folder = path / "id"
            (folder / "lukas").mkdir(parents=True)
            test = dict(instance_id="id", base_commit="d"*40, grader=LOCK["graderHarnessTree"],
                        image_id="sha256:" + "f"*64, script_sha256=sha(b"script"), evidence_version=2, rendered_sha256=sha(b"sample"))
            contract = dict(test, split="verified")
            plan = dict(tasks={"id":test}, split="verified")
            grade = dict(contract, patch_sha256=sha(b"delta"))
            usage = account([receipt()])
            keys = dict(instance_id="id", run_id="run", base_commit="d"*40)
            proof = dict(instance_id="id", base_commit="d"*40, version=1, raw="delta", cleaned="delta",
                         empty=False, recovered_commands=1)
            proof["digest"] = sha(encode(proof))
            files = {
                "intent.json":encode(dict(keys, model=MODEL, effort="xhigh", image=test["image_id"], synthetic=False)),
                "dispatch.json":encode(dict(keys, prompt_sha256=sha(b"sample"))),
                "container.json":encode({"id":"1"*64}),
                "prompt.txt":b"sample", "capture.json":encode(proof),
                "worker.json":encode(dict(finish="stop", usage=usage, success=True, exit_code=0, timeout=False)),
                "lukas/transcript.jsonl":encode(dict(runde=0, model=MODEL, requestedEffort="xhigh")),
                "lukas/result.json":encode(dict(finish="stop", usage=usage, reasoningEffort="xhigh")),
                "lukas/usage.jsonl":encode(receipt()),
            }
            logs = path / "logs" / MODEL.replace("/", "__") / "id"
            logs.mkdir(parents=True)
            reports = {"patch.diff":b"delta", "eval.sh":b"script", "test_output.txt":b"output",
                       "report.json":encode({"id":{"resolved":False, "patch_successfully_applied":True}})}
            reports["verified.json"] = encode(verification(grade, reports))
            for key, raw in reports.items():
                (logs / key).write_bytes(raw)
            for key, raw in files.items():
                (folder / key).write_bytes(raw)
            for state in (None, dict(run_id="run", instance_id="id", model=MODEL, state="running")):
                if state:
                    (folder / "metadata.json").write_bytes(encode(state))
                record = bind_submission("id", "run", contract, folder, state, None)
                (folder / "grading.json").write_bytes(encode(grade))
                self.assertEqual(record["prediction"]["model_patch"], "delta")
                def verify():
                    return inspect_task("id", "run", folder, path / "logs", state, None, False, lambda *_:None, plan)
                result = verify()
                self.assertEqual(result["status"], "unresolved")
                self.assertEqual(result["missing"], [])
                self.assertIn("prediction", result["recovered"])
                self.assertIn("git.patch", result["recovered"])
                self.assertFalse((folder / "git.patch").exists())
                for key in ["capture.json", "worker.json", "lukas/transcript.jsonl", "prompt.txt"]:
                    (folder / key).write_bytes(b"{}")
                    with self.assertRaises((Problem, KeyError)):
                        verify()
                    (folder / key).write_bytes(files[key])
                for key in reports:
                    (logs / key).write_bytes(b"{}")
                    with self.assertRaises((Problem, KeyError)):
                        verify()
                    (logs / key).write_bytes(reports[key])
                (folder / "git.patch").write_bytes(b"incorrect")
                with self.assertRaises(Problem):
                    verify()
                (folder / "git.patch").unlink()
                with self.assertRaises(Problem):
                    bind_submission("id", "run", contract, folder, state, dict(instance_id="id", model_patch="other"))
                (folder / "submission.json").unlink()
                (folder / "grading.json").unlink()

    def test_real_reports_match_the_frozen_inputs_and_recovery(self):
        import pilot
        task = {"instance_id": "id", "base_commit": "a"*40, "image_id": "sha256:" + "5"*64,
                "grader": pilot.LOCK["graderHarnessTree"], "script_sha256": sha(b"script"),
                "spec_sha256": sha(b"spec")}
        plan = {"split": "verified", "tasks": {"id": task}}
        expected = dict(task, split="verified", patch_sha256=sha(b"patch"))
        files = {"grading.json": encode(expected), "git.patch": b"patch",
                 "container.json": encode({"id": "1"*64}),
                 "intent.json": encode({"image": task["image_id"], "base_commit": "a"*40})}
        record = {"eval.sh": b"script", "patch.diff": b"patch", "test_output.txt": b"trace",
                  "report.json": encode({"id": {"resolved": False}})}
        record["recovery.json"] = encode(dict(instance_id="id", operation="parse_existing_output",
             output_sha256=sha(b"trace"), report_sha256=sha(record["report.json"]),
             patch_sha256=sha(b"patch"), script_sha256=sha(b"script")))
        check = lambda: pilot.confirm_grade_inputs("id", plan, files, record)
        check()
        for source in (files, record):
            for name in list(source):
                before = source[name]
                source[name] = b"{}"
                with self.subTest(name=name), self.assertRaises((Problem, KeyError)):
                    check()
                source[name] = before
        del record["recovery.json"]
        check()
        del record["patch.diff"]
        with self.assertRaises((Problem, KeyError)):
            check()

    def test_only_a_clean_worker_may_finish_without_a_patch(self):
        import fixed
        clean = dict(exit_code=0, success=True, finish="stop", timeout=False)
        fixed.confirm_empty(clean)
        for changed in [dict(exit_code=1), dict(exit_code=False), dict(finish="timeout"), dict(timeout=True),
                        dict(finish="billing_blocked"), dict(finish="patch_error"), dict(success=False)]:
            with self.assertRaises(Problem):
                fixed.confirm_empty(dict(clean, **changed))

    def test_aborted_grade_still_preserves_its_files(self):
        from pilot import inspect_task
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            folder = root / "task"
            folder.mkdir()
            (folder / "grading.json").write_bytes(b"{}")
            logs = root / "reports" / MODEL.replace("/", "__") / "id"
            logs.mkdir(parents=True)
            (logs / "test_output.txt").write_bytes(b"partial evidence")
            (logs / "eval.sh").write_bytes(b"partial")
            archive = {}
            row = inspect_task("id", "run", folder, root / "reports", None, None, False, archive.__setitem__)
            self.assertEqual(row["status"], "incomplete")
            self.assertEqual(archive["reports/id/test_output.txt"], b"partial evidence")
            self.assertEqual(archive["tasks/id/grading.json"], b"{}")
            self.assertIn("report.json", row["missing"])

    def test_exact_costs_and_uncertainty(self):
        full = account([receipt(number=n) for n in range(3)])
        self.assertEqual(full["input"], 300)
        self.assertEqual(full["cacheRead"], 60)
        self.assertEqual(full["costUsd"], 0.000037035)
        partial = account([receipt(), receipt(number=1, status="error", input=None, costUsd=None)])
        self.assertNotIn("costUsd", partial)
        self.assertEqual(partial["knownCostUsd"], 0.000012345)
        self.assertEqual((partial["unmeasured"], partial["unpriced"], partial["errors"]), (1, 1, 1))

    def test_fixed_wire_route_and_strict_cost_fields(self):
        for changes in (dict(frame=dict(model=MODEL[6:], effort="low")), dict(frame=None),
                        dict(reportedModel="foreign"), dict(costUsd=-1), dict(costUsd=False),
                        dict(input=True), dict(output=7.1), dict(status="unknown"),
                        dict(requestedEffort=None), dict(model="local:other")):
            with self.subTest(changes=changes), self.assertRaises(Problem):
                account([receipt(**changes)])
        with self.assertRaises(Problem):
            account([receipt(), receipt()])

    def test_never_select_a_duplicate_or_foreign_task(self):
        line = encode(dict(instance_id="sample-1"))
        with self.assertRaises(Problem):
            ledger(line + line, ["sample-1"])
        with self.assertRaises(Problem):
            ledger(line, ["other"])
        with self.assertRaises(Problem):
            ledger(line + b'{"a":', ["sample-1"])

    def test_missing_is_visible_and_unresolved_is_still_counted(self):
        self.assertEqual(empty_status("sample-1")["status"], "not_started")
        self.assertEqual(grade({"sample": dict(resolved=False, patch_successfully_applied=True)},
                               "sample", b"test failed", False), "unresolved")
        for record, log in ((dict(resolved=True), b""), (dict(resolved=1), b"tests"),
                            (dict(resolved=True, patch_successfully_applied=False), b"tests"),
                            (dict(resolved=True, synthetic=True), b"tests")):
            with self.assertRaises(Problem):
                grade({"sample": record}, "sample", log, False)

    def test_private_archive_refuses_replacement_or_foreign_digest(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            dest = root / "probe.zip"
            data = b"abc"
            manifest = dict(version=2, files={"root/file.txt": sha(data)}, purpose="synthetic")
            with ZipFile(dest, "w") as archive:
                archive.writestr("pilot.json", encode(manifest))
                archive.writestr("root/file.txt", data)
            self.assertEqual(check_archive(dest, sha(dest.read_bytes())), manifest)
            with self.assertRaises(Problem):
                check_archive(dest, "a" * 64)
            with ZipFile(dest, "a") as archive:
                archive.writestr("../foreign", b"z")
            with self.assertRaises(Problem):
                check_archive(dest, sha(dest.read_bytes()))

    def test_untrusted_or_changed_archive(self):
        with tempfile.TemporaryDirectory() as name:
            for index, key in enumerate(("a", "../hidden", r"folder\escape", "/abs")):
                dest = Path(name) / f"changed-{index}.zip"
                with ZipFile(dest, "w") as archive:
                    archive.writestr("pilot.json", encode(dict(version=2, files={key:sha(b"original")})))
                    archive.writestr(key, b"tampered" if not index else b"original")
                with self.assertRaises(Problem):
                    check_archive(dest, sha(dest.read_bytes()))


if __name__ == "__main__":
    unittest.main()
