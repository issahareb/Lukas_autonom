# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Synthetic, anonymous observations. No firm or provider is contacted."""
import copy
from hashlib import sha256
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from business import audit, inspect_plan
from protocol import digest, encode


def h(label):
    return sha256(str(label).encode()).hexdigest()


def example(n=2):
    plan = dict(version=1, protocol=h("scope"), authorization=h("private sign-off"),
                currency="EUR", work_hour=36_000_000, review_hour=72_000_000,
                sd_ppm=100_000, quality_sd_ppm=30_000, cases=[],
                baseline=dict(revision=h("old"), fixed=200_000),
                candidate=dict(revision=h("new"), fixed=400_000))
    rows = []
    for i in range(n):
        case = dict(id=h(i), group=h(f"family {i}"), source=h(f"frozen inputs {i}"))
        plan["cases"].append(case)
        for arm in ("baseline", "candidate"):
            assisted = arm == "candidate"
            rows.append(dict(case=case["id"], arm=arm, source=case["source"], proof=h((arm, i)),
                             status="accepted", safe=True, work_s=60 if assisted else 120,
                             review_s=30, rework_s=0, elapsed_s=300, attempts=int(assisted),
                             charges=20_000 if assisted else 0, held=0, overhead=10_000))
    bind(plan, rows)
    return plan, rows


def bind(plan, rows):
    commitment = digest(plan)
    for row in rows:
        row["agreement"] = commitment


class Pilot(unittest.TestCase):
    def test_receipts_from_another_agreement_do_not_transfer(self):
        plan, rows = example()
        for overrides in (dict(currency="USD"), dict(authorization=h("another pilot")),
                          dict(work_hour=plan["work_hour"] * 2),
                          dict(candidate={**plan["candidate"], "fixed": 0})):
            with self.assertRaises(ValueError):
                audit({**plan, **overrides}, rows)

    def test_agreement_binds_whole_ledger_and_first_pass_counts(self):
        plan, rows = example(35)
        for i, row in enumerate(rows[1::2]):
            row["work_s"] = 20 + i
        self.assertTrue(audit(plan, rows)["paired"]["screen_pass"])
        rows[1].update(status="corrected", rework_s=1)
        self.assertFalse(audit(plan, rows)["paired"]["screen_pass"])
        rows[1].update(status="accepted", rework_s=0, proof=rows[-1]["proof"])
        with self.assertRaises(ValueError):
            audit(plan, rows)

    def test_micro_currency_cost_and_labour(self):
        plan, rows = example()
        rows[1].update(status="corrected", rework_s=10)
        before = copy.deepcopy(rows)
        report = audit(plan, rows)
        self.assertEqual(rows, before)
        self.assertEqual(report["use"], "descriptive")
        self.assertFalse(report["public_claim"])
        self.assertEqual(report["baseline"]["total"], 3_820_000)
        candidate = report["candidate"]
        self.assertEqual(candidate["first_pass"], 1)
        self.assertEqual(candidate["verified"], 2)
        self.assertEqual(candidate["labour"], 2_500_000)
        self.assertEqual(candidate["total"], 2_960_000)
        self.assertEqual(candidate["per_verified"], 1_480_000)
        self.assertEqual(report["staff_seconds_saved"], 110)
        self.assertIsNone(report["paired"]["interval"])
        self.assertFalse(report["paired"]["screen_pass"])

    def test_failures_consume_cost_and_stay_in_the_denominator(self):
        plan, rows = example()
        rows[-1].update(status="failed", charges=120_000, attempts=4)
        report = audit(plan, rows)
        stats = report["candidate"]
        self.assertEqual(stats["total"], 2_960_000)
        self.assertEqual(stats["per_verified"], 2_960_000)
        self.assertEqual(stats["attempts"], 5)
        self.assertEqual(stats["verified"], 1)
        self.assertEqual(stats["planned"], 2)
        self.assertFalse(report["paired"]["screen_pass"])
        rows[1].update(status="failed")
        report = audit(plan, rows)
        self.assertIsNone(report["candidate"]["per_verified"])
        self.assertIsNone(report["paired"]["effect"])

    def test_hold_and_no_free_unreported_work(self):
        plan, rows = example()
        for change in (None, dict(status="ungraded"), dict(status="interrupted"),
                       dict(safe=None), dict(safe=False), dict(held=1), dict(charges=None),
                       dict(overhead=None), dict(work_s=None), dict(review_s=None)):
            with self.subTest(change=change):
                copy_rows = copy.deepcopy(rows)
                if change is None:
                    copy_rows.pop()
                else:
                    copy_rows[-1].update(**change)
                report = audit(plan, copy_rows)
                self.assertEqual(report["use"], "hold")
                self.assertIsNone(report["paired"])
                self.assertIsNone(report["candidate"]["total"])
                self.assertIsNone(report["staff_seconds_saved"])
                self.assertEqual(report["candidate"]["planned"], 2)
                self.assertGreaterEqual(report["candidate"]["known_charges"], 20_000)
                if change is None or "status" in change or "safe" in change:
                    self.assertEqual(report["candidate"]["verified"], 1)

    def test_reject_ambiguous_evidence_or_customer_data(self):
        plan, rows = example()
        for item in (dict(source=rows[0]["source"]), dict(case=h("new")), dict(arm="baseline"),
                     dict(proof=rows[0]["proof"]), dict(name="Private Name"), dict(charges=-1),
                     dict(status="corrected"), dict(safe=1), dict(work_s=True),
                     dict(attempts=0), dict(charges=0.1), dict(review_s=-1)):
            with self.subTest(item=item):
                copy_rows = copy.deepcopy(rows)
                copy_rows[-1].update(item)
                with self.assertRaises(ValueError):
                    audit(plan, copy_rows)
        with self.assertRaises(ValueError):
            audit(plan, rows + rows[:1])
        for item in (dict(currency="eur"), dict(protocol=""), dict(authorization=None),
                     dict(cases=plan["cases"] * 2), dict(cases=[]), dict(work_hour=-1)):
            with self.assertRaises(ValueError):
                inspect_plan({**plan, **item})

    def test_allocation_and_rounding(self):
        plan, rows = example(3)
        plan.update(work_hour=100, review_hour=0)
        plan["candidate"]["fixed"] = 1
        for row in rows:
            row.update(work_s=10, overhead=0, charges=0)
        bind(plan, rows)
        candidate = audit(plan, rows)["candidate"]
        self.assertEqual(candidate["labour"], 1)
        self.assertEqual(candidate["total"], 2)
        self.assertEqual(candidate["per_verified"], 1)

    def test_same_cluster_never_counts_as_independent(self):
        plan, rows = example(60)
        for i, case in enumerate(plan["cases"]):
            case["group"] = h(f"group {i // 2}")
            rows[2 * i + 1]["work_s"] += i
        bind(plan, rows)
        result = audit(plan, rows)
        self.assertEqual(result["paired"]["clusters"], 30)
        self.assertEqual(result["paired"]["draws"], 9999)
        self.assertEqual(result["paired"], audit(plan, rows[::-1])["paired"])
        self.assertNotIn(h(0), encode(result).decode())
        plan["cases"][0]["group"] = h("group 2")
        with self.assertRaises(ValueError):
            inspect_plan(plan)

    def test_cli_inspects_the_plan_and_holds_changed_inputs_privately(self):
        plan, rows = example()
        private = encode(rows[0]) + b"\n"
        with tempfile.TemporaryDirectory() as work:
            folder = Path(work)
            config, records = folder / "plan.json", folder / "private.jsonl"
            config.write_bytes(encode(plan))
            records.write_bytes(b"".join(encode(r) + b"\n" for r in rows))
            command = [sys.executable, "-I", "-S", "-B", str(Path(__file__).with_name("business.py"))]

            def call(*args):
                return subprocess.run(command + list(args), capture_output=True, timeout=15)

            check = call("inspect", config)
            self.assertEqual(check.returncode, 0)
            digest = sha256(config.read_bytes()).hexdigest()
            self.assertIn(digest.encode(), check.stdout)
            args = ["review", config, digest, records, sha256(records.read_bytes()).hexdigest()]
            self.assertEqual(call(*args).returncode, 0)
            records.write_bytes(private)
            self.assertEqual(call(*args).returncode, 2)
            args[-1] = sha256(private).hexdigest()
            self.assertEqual(call(*args).returncode, 1)
            for bad in (b'{"email":"PRIVATE","email":false}\n', private[:-1]):
                records.write_bytes(bad)
                args[-1] = sha256(bad).hexdigest()
                result = call(*args)
                self.assertEqual(result.returncode, 2)
                self.assertNotIn(b"PRIVATE", result.stdout + result.stderr)
                self.assertNotIn(str(work).encode(), result.stdout + result.stderr)
            config.write_bytes(encode(plan) + b"\n")
            self.assertEqual(call("review", config, digest, records, args[-1]).returncode, 2)


if __name__ == "__main__":
    unittest.main()
