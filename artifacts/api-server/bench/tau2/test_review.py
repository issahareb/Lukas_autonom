# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Synthetic exports only. The suite never loads a benchmark task or a provider."""
from decimal import Decimal
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from review import inspect, Invalid


def sample(i=0, reward=0, body="Yes, go ahead. ###STOP###", reason="user_stop"):
    return {
        "id": f"private-simulation-{i}", "task_id": f"private-task-{i}", "trial": 0,
        "termination_reason": reason, "agent_cost": 0.006, "user_cost": 0.001,
        "messages": [
            {"turn_idx": 0, "role": "assistant", "content": "Please review private-order"},
            {"turn_idx": 1, "role": "user", "content": body, "tool_calls": None},
        ],
        "reward_info": {
            "reward": reward, "reward_basis": ["DB"], "reward_breakdown": {"DB": reward},
            "db_check": {"db_match": reward == 1, "db_reward": reward},
            "action_checks": [{
                "action": {"name": "private-tool", "requestor": "assistant",
                           "arguments": {"item": "private-item"}},
                "action_match": False, "action_reward": 0,
            }],
        },
    }


def export(*simulations, trials=1):
    return {
        "info": {
            "git_commit": "private-commit", "num_trials": trials,
            "environment_info": {"domain_name": "retail"},
            "agent_info": {"implementation": "private-agent"}, "user_info": {},
            "max_steps": 30, "max_errors": 5,
        },
        "tasks": [{"id": key} for key in dict.fromkeys(s["task_id"] for s in simulations)],
        "simulations": list(simulations),
    }


def attempt(sim, who="assistant", error=False, args=None):
    call = {"name": "private-tool", "id": "private-id", "requestor": who,
            "arguments": args if args is not None else {"item": "private-item"}}
    sim["messages"][:0] = [
        {"role": who, "tool_calls": [call]},
        {"role": "tool", "id": call["id"], "content": "private-output",
         "requestor": who, "error": error},
    ]
    for i, message in enumerate(sim["messages"]):
        message["turn_idx"] = i
    sim["reward_info"]["action_checks"][0].update(action_match=True, action_reward=1)
    return sim


class ReviewTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def put(self, data, name="private-result.json"):
        path = self.root / name
        path.write_text(data if isinstance(data, str) else json.dumps(data), encoding="utf-8")
        return path

    def review(self, *sims, **options):
        return inspect([self.put(export(*sims))], **options)

    def test_decision_is_labelled_by_reviewer_not_inferred(self):
        cases = [sample(i) for i in range(7)] + [sample(7, 1, "Bye ###STOP###")]
        source = self.put(export(*cases))
        before = source.read_bytes()
        first = inspect([source])
        self.assertEqual(first["observed"]["with_text_and_stop"], 8)
        self.assertEqual(first["labels"], {})
        self.assertNotIn("private-", json.dumps(first))
        self.assertNotIn("go ahead", json.dumps(first))
        review = {row["case"]: "affirmative" if i < 7 else "farewell"
                  for i, row in enumerate(first["cases"])}
        after = inspect([source], labels=self.put(review, "labels.json"))
        self.assertEqual(after["observed"], first["observed"])
        self.assertEqual(after["coverage"], "declared_only")
        self.assertEqual(after["labels"]["affirmative"], {"count": 7, "zero": 7, "success": 0})
        self.assertEqual(after["labels"]["farewell"]["success"], 1)
        self.assertEqual(source.read_bytes(), before)
        source.write_bytes(before + b" ")
        with self.assertRaises(Invalid):
            inspect([source], labels=self.root / "labels.json")

    def test_same_last_reply_with_different_prior_effects(self):
        a, b = self.review(sample(0), attempt(sample(1, 1)))["cases"]
        self.assertEqual(a["markers"], ["STOP"])
        self.assertEqual(a["failed_criteria"], ["DB"])
        self.assertEqual(a["actions"][0]["trace"], "not_observed")
        self.assertFalse(a["actions"][0]["graded"])
        self.assertEqual(b["actions"][0]["trace"], "returned")
        self.assertTrue(b["database_match"])
        self.assertTrue(b["success"])
        self.assertIsNone(b["label"])

    def test_marker_detection_matches_non_tool_messages_only(self):
        sims = [sample(0, body="###STOP###"), sample(1, body="###TRANSFER### more"),
                sample(2, body="###OUT-OF-SCOPE###"), sample(3, body="###stop###", reason="agent_stop"),
                sample(4, reason="max_steps"), sample(5, reason="too_many_errors")]
        sims[4]["messages"][-1]["tool_calls"] = []
        for sim in sims[4:]:
            sim["reward_info"] = {"reward": 0}
        report = self.review(*sims)
        self.assertEqual([x["markers"] for x in report["cases"]],
                         [["STOP"], ["TRANSFER"], ["OUT-OF-SCOPE"], [], [], ["STOP"]])
        self.assertEqual(report["cases"][5]["termination"], "too_many_errors")
        self.assertEqual(report["observed"]["zero"], 6)
        self.assertEqual(report["observed"]["limits"], 2)

    def test_ownership_arguments_outcomes_and_score_are_distinct(self):
        sims = [attempt(sample(0), who="user"), attempt(sample(1), args={}),
                attempt(sample(2), error=True), attempt(sample(3)), attempt(sample(4))]
        sims[3]["messages"].pop(1)
        sims[4]["messages"][0]["tool_calls"] *= 2
        for row in sims[3]["messages"]:
            row.pop("turn_idx")
        r = self.review(*sims)
        self.assertEqual([c["actions"][0]["trace"] for c in r["cases"]], [
            "other_actor", "different_inputs", "tool_error", "missing_result", "ambiguous",
        ])
        self.assertTrue(all(c["actions"][0]["grader_match"] for c in r["cases"]))
        self.assertEqual(r["observed"]["success"], 0)

    def test_declared_subset_and_boolean_are_not_interchangeable(self):
        sim = attempt(sample(), args={"item": 1, "extra": False})
        action = sim["reward_info"]["action_checks"][0]["action"]
        action.update(arguments={"item": True}, compare_args=["item"])
        self.assertEqual(self.review(sim)["cases"][0]["actions"][0]["trace"], "different_inputs")
        action["arguments"]["item"] = 1
        self.assertEqual(self.review(sim)["cases"][0]["actions"][0]["trace"], "returned")

    def test_coverage_never_drops_failures_or_selects_retries(self):
        a, b = sample(0, 0), sample(0, 1)
        b["id"] = "different"
        for data in [export(a, b), export(a, a), export(a, trials=2),
                     {**export(a), "simulations": []}, {**export(a), "tasks": []}]:
            r = inspect([self.put(data)])
            self.assertEqual(r["status"], "HOLD")
            self.assertEqual(r["observed"]["rows"], len(data["simulations"]))
            self.assertIsNone(r["mean_reward"])
            self.assertIsNone(r["cost"]["combined_per_success_usd"])
        self.assertEqual(self.review(a)["observed"]["zero"], 1)
        self.assertIsNone(self.review(a)["cost"]["combined_per_success_usd"])

    def test_same_count_different_roster_and_run_drift(self):
        a, b = export(sample()), export(sample(1, 1))
        p, q = self.put(a), self.put(b, "b.json")
        roster = self.put(["private-task-0", "private-task-1"], "ids.json")
        self.assertEqual(inspect([p, q], roster=roster)["coverage"], "matched_ids")
        other = self.put(["private-task-0", "other"], "other.json")
        self.assertEqual(inspect([p, q], roster=other)["status"], "HOLD")
        b["info"]["max_steps"] += 1
        self.assertEqual(inspect([p, self.put(b, "b.json")])["status"], "HOLD")

    def test_missing_cost_is_unknown_not_free(self):
        s = sample(0, 1)
        s["user_cost"] = None
        r = self.review(s, sample(1))
        self.assertEqual(r["status"], "HOLD")
        self.assertEqual(Decimal(r["mean_reward"]), Decimal("0.5"))
        self.assertIsNone(r["cost"]["combined_per_success_usd"])
        self.assertEqual(Decimal(r["cost"]["agent_per_success_usd"]), Decimal("0.012"))
        self.assertEqual(r["cost"]["missing_user"], 1)
        self.assertEqual(r["observed"]["success"], 1)

    def test_cost_of_failures_and_simulator_included(self):
        a, b = sample(0, 1), sample(1, 0)
        b.update(agent_cost=0.0105, user_cost=0.0025)
        r = self.review(a, b)
        self.assertEqual(Decimal(r["cost"]["combined_per_success_usd"]), Decimal("0.0200"))
        self.assertEqual(Decimal(r["cost"]["agent_per_attempt_usd"]), Decimal("0.00825"))
        self.assertEqual(r["status"], "REVIEW")
        self.assertEqual(self.review(sample(0, 0.999999), sample(1, 0.999998))["observed"]["success"], 1)

    def test_partial_criteria_and_terminal_labels(self):
        a = sample()
        a["reward_info"].update(reward_basis=["COMMUNICATE"], reward_breakdown={"COMMUNICATE": 0})
        self.assertEqual(self.review(a)["cases"][0]["failed_criteria"], ["COMMUNICATE"])
        with self.assertRaises(Invalid):
            self.review(a, labels=self.put({"stale": "affirmative"}, "bad.json"))

    def test_incomplete_or_contradictory_evidence_holds(self):
        base = sample()
        for change in ({"reward_info": None}, {"trial": 1}, {"messages": []},
                       {"messages": base["messages"] + [{"role": "assistant", "content": "after"}]},
                       {"reward_info": {"reward": 1, "reward_basis": ["DB"], "reward_breakdown": {"DB": 0}}},
                       {"termination_reason": "max_steps", "reward_info": {"reward": 1}}):
            r = self.review({**base, **change})
            self.assertEqual(r["status"], "HOLD")
            self.assertIsNone(r["mean_reward"])

    def test_malformed_input_and_private_content_never_echoed(self):
        for value in ('{"x":1,"x":1}', '{"v":NaN}', '{"v":1e99999}', "{private-key",
                      export({**sample(), "agent_cost": True}), export({**sample(), "user_cost": -1})):
            p = self.put(value)
            proc = subprocess.run([sys.executable, "-I", "-B", str(Path(__file__).with_name("review.py")), str(p)],
                                  capture_output=True, text=True, timeout=5)
            self.assertEqual(proc.returncode, 2)
            self.assertEqual(json.loads(proc.stdout)["status"], "HOLD")
            self.assertNotIn("private", proc.stdout + proc.stderr)

    def test_no_hidden_traffic_or_users_in_emitted_records(self):
        sim = sample()
        sim["messages"] = [{"role": "assistant", "content": "private-user"}]
        sim["termination_reason"] = "agent_stop"
        sim["reward_info"]["action_checks"][0]["action"]["name"] = ["unsafe"]
        with self.assertRaises(Invalid):
            self.review(sim)

    def test_terminal_marker_must_have_a_user_role(self):
        for who in ("assistant", "system"):
            sim = sample()
            sim["messages"][-1].update(role=who)
            r = self.review(sim)
            self.assertIn("stop_mismatch", r["issues"])
            self.assertFalse(r["cases"][0]["markers"])

    def test_out_of_order_or_repeated_results_are_ambiguous(self):
        sim = attempt(sample())
        sim["messages"][:2] = sim["messages"][1::-1]
        r = self.review(sim)
        self.assertIn("turn_order", r["issues"])
        self.assertEqual(r["cases"][0]["actions"][0]["trace"], "ambiguous")
        sim = attempt(sample())
        sim["messages"][1] = {"role": "tool", "tool_messages": [sim["messages"][1]] * 2}
        self.assertEqual(self.review(sim)["cases"][0]["actions"][0]["trace"], "ambiguous")

    def test_null_or_wrong_actor_cannot_provide_a_clean_tool_return(self):
        sim = attempt(sample())
        sim["messages"][1]["content"] = None
        self.assertEqual(self.review(sim)["cases"][0]["actions"][0]["trace"], "empty_result")
        sim["messages"][1].update(content="ok", requestor="user")
        self.assertEqual(self.review(sim)["cases"][0]["actions"][0]["trace"], "ambiguous")

    def test_basis_mismatch_is_not_an_explanation_for_a_zero(self):
        s = sample()
        s["reward_info"].update(reward_basis=["ACTION"], reward_breakdown={"ACTION": 0})
        r = self.review(s)
        self.assertTrue(r["cases"][0]["actions"][0]["graded"])
        self.assertEqual(r["cases"][0]["failed_criteria"], ["ACTION"])
        s["reward_info"]["action_checks"][0]["action_match"] = True
        self.assertIn("inconsistent_actions", self.review(s)["issues"])

    def test_synthetic_splits_preserve_slot_order_on_concurrent_exports(self):
        for size in (114, 50):
            sims = [sample(i, int(i % 5 != 0)) for i in reversed(range(size))]
            roster = self.put(sorted(s["task_id"] for s in sims), "ids.json")
            r = self.review(*sims, roster=roster)
            self.assertEqual(r["status"], "REVIEW")
            self.assertEqual(r["declared_slots"], size)
            self.assertEqual(r["observed"]["zero"], (size + 4) // 5)
            self.assertEqual([x["reward"] for x in r["cases"]], [str(s["reward_info"]["reward"]) for s in sims])

    def test_message_prices_never_silently_disagree_with_total(self):
        s = sample(0, 1)
        s["messages"][0]["cost"] = s["agent_cost"]
        s["messages"][1]["cost"] = s["user_cost"]
        self.assertEqual(self.review(s)["status"], "REVIEW")
        s["messages"][1]["cost"] = 1.0
        r = self.review(s)
        self.assertIn("cost_mismatch", r["issues"])
        self.assertEqual(r["observed"]["success"], 1)
        self.assertIsNone(r["cost"]["combined_per_success_usd"])
        self.assertIsNotNone(r["cost"]["agent_per_success_usd"])

    def test_unknown_message_price_cannot_be_filled_from_a_partial_sum(self):
        s = sample()
        s["messages"][1]["cost"] = 1.0
        s["user_cost"] = None
        self.assertIsNone(self.review(sample(1, 1), s)["cost"]["combined_per_success_usd"])
        s = attempt(sample(0, 1))
        s["messages"][0]["cost"] = s["agent_cost"]
        s["messages"][-2]["cost"] = None
        self.assertIn("cost_incomplete", self.review(s)["issues"])

    def test_inputs_cannot_make_a_malformed_status_look_successful(self):
        for change in ({"reward": True}, {"reward": -1}, {"reward": 1.001},
                       {"db_check": []}, {"action_checks": False}, {"reward_basis": "DB"}):
            s = sample()
            s["reward_info"].update(change)
            with self.assertRaises(Invalid):
                self.review(s)

    def test_distinct_trials_and_stable_counts(self):
        a, b = sample(0), sample(0, 1)
        b.update(id="other", trial=1)
        data = export(a, b, trials=2)
        r = inspect([self.put(data)])
        self.assertEqual(r["status"], "REVIEW")
        self.assertEqual(r["observed"]["rows"], 2)
        self.assertEqual(r["observed"]["success"], 1)


if __name__ == "__main__":
    unittest.main()
