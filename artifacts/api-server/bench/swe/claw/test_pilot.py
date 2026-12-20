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
