# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Synthetic arithmetic and refusal tests only. Never invoke inference."""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import verify_three as check


def fixture():
    pairs = []
    for n in range(3):
        pair = {}
        for split, (_, count) in check.SPLITS.items():
            run = split + str(n)
            ids = [split+str(i) for i in range(count)]
            plan = dict(run=run, split=split, ids=ids, tasks={k: {"image": k} for k in ids},
                        model=check.MODEL, effort=check.EFFORT, turns=300, timeout=3600, runtime=run,
                        upstream=check.LOCK["commit"], installed={}, protocol={}, node="22",
                        python="3.11", preparation=run)
            rows = [dict(instance_id=k, status="resolved" if i > n else "empty_patch")
                    for i, k in enumerate(ids)]
            data = dict(purpose="private_run_diagnostics", complete=True, issues=[], expected=count,
                        run=run, split=split, tasks=rows)
            pair[split] = dict(run=run, archive_sha256="a"+run, plan_sha256="p"+run,
                               manifest=data, plan=plan)
        pairs.append(pair)
    return pairs


class Archive(unittest.TestCase):
    def test_bad_digest_rejected_before_task_processing(self):
        with tempfile.TemporaryDirectory() as folder:
            archive = Path(folder) / "evidence.zip"
            archive.write_bytes(b"damaged")
            record = dict(archive=str(archive), bench=folder, work=folder, run="example",
                          archive_sha256="0"*64, plan_sha256="1"*64)
            with self.assertRaisesRegex(ValueError, "Archive changed"):
                check.restore(record, "verified")


class Review(unittest.TestCase):
    def setUp(self):
        mocked = patch.object(check, "restore", lambda e, split: (e["manifest"], e["plan"]))
        mocked.start()
        self.addCleanup(mocked.stop)

    def test_denominator(self):
        result = check.summarize(fixture())
        self.assertEqual(result["resolved"], [348, 346, 344])
        self.assertEqual(result["mean"], 1038/1050)
        self.assertFalse(result["official"])

    def test_incomplete_or_reused(self):
        p = fixture()
        for value in (p[:2], p + p[:1], p[:2]+p[:1], p[:2]+[{"verified": p[2]["verified"]}]):
            with self.assertRaises(ValueError):
                check.summarize(value)

    def test_reject_drift(self):
        for key, value in (("effort","adaptive"), ("turns",301), ("timeout",50),
                           ("node","24"), ("preparation","verified0"), ("model","other")):
            p = fixture()
            p[1]["verified"]["plan"][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                check.summarize(p)

    def test_reject_ambiguity(self):
        for edit in (lambda e: e["manifest"].update(complete=False), lambda e: e["manifest"]["tasks"].pop(),
                     lambda e: e["manifest"]["tasks"][0].update(status="timeout"),
                     lambda e: e["manifest"]["tasks"][1].update(instance_id="verified0"),
                     lambda e: e["plan"]["tasks"]["verified0"].update(image="new"),
                     lambda e: e.update(archive_sha256="averified2")):
            p = fixture()
            edit(p[1]["verified"])
            with self.assertRaises(ValueError):
                check.summarize(p)


if __name__ == "__main__":
    unittest.main()
