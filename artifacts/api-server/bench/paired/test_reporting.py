# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Statistical checks on manufactured outcomes. These are not participant results."""
from copy import deepcopy
import unittest

from protocol import build
from reporting import compare, describe, summarize
from test_protocol import example


def sample(metric="success", count=40, repeats=2):
    config, worlds = example(count, repeats)
    config["metric"] = metric
    if metric == "wealth":
        config["design"]["wealth_margin"] = 100
    if metric == "efficiency":
        # Manufactured receipts simulate a live protocol. No provider is contacted.
        config["execution"] = "live"
        config["limits"]["nano_usd"] = 10000
        config["design"]["quality_sd_ppm"] = 15000
    plan = build(config, worlds)
    rows = []
    for arm in ("candidate", "baseline", "control"):
        for i in range(count):
            for _ in range(repeats):
                success = int(i % 4 != 0 or (arm == "candidate" and i % 8 == 0))
                rows.append(dict(scenario=str(i), arm=arm, status="graded", success=success,
                                 safe=True, score=success, attempts=1, ms=50, tools=2, human=0,
                                 common=800 if arm == "candidate" else 1000, provider=600, full=700,
                                 known=600, held=0, unknown=0))
    return plan, rows


class ReportTest(unittest.TestCase):
    def test_denominators_and_undefined_total(self):
        plan, rows = sample()
        rows = [r for r in rows if r["arm"] == "control"]
        for r in rows:
            r["success"] = 0
        rows[0].update(status="missing", common=None, score=None)
        result = describe(rows)
        self.assertEqual(result["planned"], 80)
        self.assertEqual(result["success_rate"], 0)
        self.assertIsNone(result["common"]["total"])
        self.assertIsNone(result["provider"]["per_success"])
        self.assertIsNone(result["mean_score"])
        self.assertEqual(result["provider"]["total"], 48000)

    def test_same_scenario_twice_adds_no_independent_information(self):
        plan, rows = sample()
        before = compare(plan["config"], rows, "baseline", "rng")
        _, larger = sample(repeats=5)
        after = compare(plan["config"], larger, "baseline", "rng")
        self.assertEqual(before, after)
        self.assertEqual(before["clusters"], 40)
        self.assertEqual(before["effect"], .125)
        self.assertEqual(before["comparisons"], 2)
        self.assertEqual(before["target"], .05)
        for r in rows:
            if r["arm"] == "candidate":
                r["common"] = 1100
        self.assertFalse(compare(plan["config"], rows, "baseline", "rng")["screen_pass"])

    def test_efficiency_quality_and_undefined_draws(self):
        plan, rows = sample("efficiency")
        result = compare(plan["config"], rows, "baseline", "rng")
        self.assertAlmostEqual(result["effect"], 1 - (800 / .875) / (1000 / .75))
        self.assertEqual(result["comparisons"], 4)
        self.assertEqual(result["quality_effect"], .125)
        for r in rows:
            if r["arm"] == "candidate":
                r["success"] = int(r["scenario"] == "1")
        result = compare(plan["config"], rows, "baseline", "rng")
        self.assertIsNone(result["interval"])
        self.assertGreater(result["undefined_draws"], 0)
        self.assertFalse(result["screen_pass"])

    def test_wealth_keeps_units_across_zero(self):
        plan, rows = sample("wealth")
        for r in rows:
            r["score"] = -10 + (int(r["scenario"]) if r["arm"] == "candidate" else 0)
        result = compare(plan["config"], rows, "control", "rng")
        self.assertEqual(result["effect"], 19.5)
        self.assertEqual(result["target"], 100)
        self.assertEqual(result["units"], "minor_currency")
        for r in rows:
            r["score"] += 110
        result = compare(plan["config"], rows, "control", "rng")
        self.assertAlmostEqual(result["effect"], .195)
        self.assertEqual(result["units"], "fraction")

    def test_diagnostics_gaps_and_blocked_claims(self):
        plan, rows = sample()
        review = dict(primary=rows, secondary=rows, complete=True, violations={})
        report = summarize(plan, review)
        self.assertEqual(len(report["gaps"]), 3)
        self.assertEqual(report["use"], "development-only")
        self.assertFalse(report["public_claim"])
        altered = deepcopy(review)
        altered.update(complete=False, violations={"safety": 1})
        altered["primary"][0]["safe"] = False
        report = summarize(plan, altered)
        self.assertEqual(report["use"], "hold")
        self.assertEqual(report["pairs"], {})
        self.assertFalse(report["public_claim"])

    def test_protect_native_and_scripted_tracks(self):
        plan, rows = sample()
        review = dict(primary=rows, secondary=rows, complete=True, violations={})
        plan["config"]["phase"] = "validation"
        self.assertEqual(summarize(plan, review)["use"], "scripted-only")
        plan["config"].update(execution="live", track="native")
        self.assertEqual(summarize(plan, review)["use"], "native-only")
        plan["config"].update(track="common")
        candidate = summarize(plan, review)
        self.assertEqual(candidate["use"], "independent-review-required")
        self.assertFalse(candidate["public_claim"])
