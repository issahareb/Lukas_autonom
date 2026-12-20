# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Offline benchmark evidence controls. No checkout, Docker, credentials or model required."""
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

from guarded_infer import MODEL
from sealed_patch import Problem, encode, sha
from pilot import account, ledger, check_archive, grade, snapshot, empty_status


def receipt(*, number=0, **changes):
    return dict(dict(attemptId=str(number), model=MODEL, requestedEffort="xhigh",
                     turn=number, retry=1, phase="start", status="ok", reportedModel=MODEL[6:],
                     input=100, output=10, cacheRead=20, cacheWrite=0, costUsd=0.000012345,
                     frame=dict(model=MODEL[6:], effort="xhigh")), **changes)


class Controls(unittest.TestCase):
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
