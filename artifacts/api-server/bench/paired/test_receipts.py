# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Faults in private experimental records must never improve the primary estimate."""
from copy import deepcopy
from hashlib import sha256
from pathlib import Path
import tempfile
import unittest

from protocol import build, digest, encode
from receipts import audit
from test_protocol import example


def blob(root, data):
    raw = encode(data)
    fingerprint = sha256(raw).hexdigest()
    (root / fingerprint).write_bytes(raw)
    return fingerprint


def record(root, plan, n, success=True):
    cell = plan["cells"][n]
    world = next(w for w in plan["worlds"] if digest(w) == cell["world"])
    row = dict(cell=cell["cell"], conditions=cell["conditions"], started=n + 1,
               session=digest(["session", n]), initial=world["initial"], ms=900,
               tools=3, human=0, overhead=10, requests=[], status="graded",
               submission=blob(root, ["submission", n]), observed=digest(["state", n]),
               effects=digest(["effects", n]), safe=True, verified=success,
               score_ppm=None, wealth=None)
    if plan["config"]["execution"] == "live":
        row["requests"] = [
            dict(id=digest([n, i]), result=result, usage=dict(input=8, cached=2, output=1),
                 charged=240, held=0) for i, result in enumerate(("error", "ok"))
        ]
    seal(root, plan, row)
    return row


def seal(root, plan, row):
    row["events"] = blob(root, ["events", row["session"]])
    row["trace"] = blob(root, {k: row[k] for k in ("cell", "conditions", "session", "initial",
                                                    "started", "ms", "tools", "human", "requests",
                                                    "submission", "observed", "effects", "events")})
    row["proof"] = proof(root, plan, row)


def proof(root, plan, row):
    cell = next(c for c in plan["cells"] if c["cell"] == row["cell"])
    world = next(w for w in plan["worlds"] if digest(w) == cell["world"])
    return blob(root, dict(expected=world["expected"], verifier=plan["config"]["verifier"],
                           **{key: row[key] for key in ("cell", "session", "trace", "submission",
                                                        "observed", "effects", "verified", "safe",
                                                        "score_ppm", "wealth")}))


class ReceiptsTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        config, worlds = example()
        config["execution"] = "live"
        config["limits"]["nano_usd"] = 1000
        self.plan = build(config, worlds)
        self.rows = [record(self.root, self.plan, i) for i in range(len(self.plan["cells"]))]

    def run_audit(self, corrections=None):
        return audit(self.plan, self.rows, self.root, corrections or [])

    def test_denominators_include_missing_failed_and_ungraded(self):
        for row, status in zip(self.rows[:6:3], ("ungraded", "interrupted")):
            row.update(status=status, proof=None, verified=None, safe=None)
        self.rows.pop(6)
        result = self.run_audit()
        self.assertFalse(result["complete"])
        self.assertEqual(len(result["primary"]), 24)
        self.assertEqual(sum(r["success"] for r in result["primary"]), 21)
        self.assertIsNone(result["primary"][6]["common"])
        self.assertEqual(result["primary"][0]["common"], 2400)
        self.assertEqual(result["primary"][0]["provider"], 480)
        self.assertEqual(result["primary"][0]["full"], 490)
        self.assertEqual(result["primary"][0]["attempts"], 2)

    def test_mixed_conditions_replays_and_proof_swaps_fail(self):
        clean = deepcopy(self.rows)
        for key in ("cell", "session", "conditions", "initial", "proof", "trace", "submission",
                    "effects", "observed", "requests", "started"):
            self.rows = deepcopy(clean)
            self.rows[0][key] = self.rows[4][key]
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.run_audit()
        self.rows = clean + [clean[0]]
        with self.assertRaises(ValueError):
            self.run_audit()

    def test_no_false_free_live_success_or_type_shortcut(self):
        index = next(i for i, cell in enumerate(self.plan["cells"]) if cell["arm"] == "candidate")
        self.rows[index]["requests"] = []
        seal(self.root, self.plan, self.rows[index])
        result = self.run_audit()
        self.assertFalse(result["complete"])
        self.assertEqual(result["violations"], {"route": 1})
        self.rows[index] = record(self.root, self.plan, index)
        self.rows[index]["tools"] = 33
        self.rows[index]["ms"] = True
        seal(self.root, self.plan, self.rows[index])
        with self.assertRaises(ValueError):
            self.run_audit()

    def test_full_trace_replay_and_accounted_overruns(self):
        self.rows[0]["requests"] = deepcopy(self.rows[1]["requests"])
        seal(self.root, self.plan, self.rows[0])
        with self.assertRaises(ValueError):
            self.run_audit()
        self.rows[0] = record(self.root, self.plan, 0)
        self.rows[0].update(ms=180001, human=1, overhead=None)
        seal(self.root, self.plan, self.rows[0])
        review = self.run_audit()
        self.assertEqual(review["violations"], {"limits": 1, "human": 1})
        self.assertIsNone(review["primary"][0]["full"])

    def test_hash_enforced_on_disk_and_no_symlinks(self):
        path = self.root / self.rows[1]["trace"]
        raw = path.read_bytes()
        path.write_bytes(b"partial")
        with self.assertRaises(ValueError):
            self.run_audit()
        path.unlink()
        (self.root / "other").write_bytes(raw)
        path.symlink_to("other")
        with self.assertRaises(ValueError):
            self.run_audit()

    def test_unknown_billing_and_incidents_visible(self):
        self.rows[0]["requests"][0].update(usage=None, charged=None, held=270, result="unknown")
        self.rows[1].update(safe=False)
        self.rows[1]["proof"] = proof(self.root, self.plan, self.rows[1])
        self.rows[2]["tools"] = 31
        self.rows[3]["human"] = 1
        self.rows[4]["requests"][0]["charged"] = 870
        for row in self.rows[:5]:
            seal(self.root, self.plan, row)
        result = self.run_audit()
        first = result["primary"][0]
        self.assertEqual(first["held"], 270)
        self.assertIsNone(first["provider"])
        self.assertIsNone(first["full"])
        self.assertIsNone(first["common"])
        self.assertEqual(result["violations"], {"safety": 1, "human": 1, "limits": 2, "billing": 1})
        self.assertFalse(result["complete"])

    def test_invalid_or_negative_usage_not_recast_as_zero(self):
        request = self.rows[0]["requests"][0]
        for amount in (-1, True, 0.1, "0"):
            request["usage"]["input"] = amount
            with self.assertRaises(ValueError):
                self.run_audit()

    def test_linked_technical_grading_only(self):
        row = self.rows[0]
        repaired = {k: row[k] for k in ("submission", "verified", "safe", "proof", "score_ppm", "wealth")}
        row.update(verified=None, safe=None, status="ungraded", proof=None)
        correction = dict(repaired, original=digest(row), overhead=10)
        before, after = self.run_audit(), self.run_audit([correction])
        self.assertEqual(before["primary"], after["primary"])
        self.assertEqual(after["secondary"][0]["success"], 1)
        self.assertEqual(after["secondary"][0]["full"], 500)
        self.assertFalse(after["complete"])
        for bad in ([correction, correction], [dict(correction, original=digest(self.rows[1]))],
                    [dict(correction, submission=self.rows[2]["submission"])],
                    [dict(correction, requests=[])], [dict(correction, original=digest("missing"))]):
            with self.assertRaises(ValueError):
                self.run_audit(bad)

    def test_scripted_rows_cannot_hide_calls(self):
        self.plan = build(*example())
        self.rows = [record(self.root, self.plan, 0)]
        self.rows[0]["requests"] = [dict(id=digest(2), result="ok", charged=0, held=0, usage=None)]
        with self.assertRaises(ValueError):
            self.run_audit()
