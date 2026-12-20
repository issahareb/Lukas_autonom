# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Restart rules. No network, grader or billable worker."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from fixed import act, choose, use_inference, allowed_env, available, confirm_image
from sealed_patch import Problem


class Control(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.task = self.root / "sample"
        self.report = self.root / "log"

    def touch(self, *files):
        for name in files:
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.touch()

    def state(self):
        return choose(self.task, self.report)

    def test_only_a_completely_untouched_slot_is_billable(self):
        self.assertEqual(self.state(), "new")
        self.touch("sample/intent.json")
        self.assertEqual(self.state(), "inspect")
        self.touch("sample/dispatch.json")
        self.assertEqual(self.state(), "inspect")
        self.touch("sample/worker.json")
        self.assertEqual(self.state(), "collect_only")
        self.touch("sample/capture.json")
        self.assertEqual(self.state(), "grade_only")
        self.touch("sample/grading.json")
        self.assertEqual(self.state(), "inspect")
        self.touch("log/test_output.txt")
        self.assertEqual(self.state(), "restore_only")
        self.touch("log/report.json")
        self.assertEqual(self.state(), "verify_only")

    def test_orphaned_test_record_or_stale_link_blocks_dispatch(self):
        self.touch("log/test_output.txt")
        self.assertEqual(self.state(), "inspect")
        self.task.symlink_to(self.root / "missing")
        with self.assertRaises(Problem):
            self.state()

    def test_grade_recovery_cannot_invoke_a_new_agent(self):
        for state in ("collect_only", "grade_only", "restore_only", "verify_only", "inspect"):
            for action in ("recover", "continue", "check"):
                self.assertFalse(use_inference(action, state))
        self.assertFalse(use_inference("recover", "new"))
        self.assertTrue(use_inference("continue", "new"))

    def test_a_recovered_task_and_agent_start_do_not_share_a_step(self):
        actions = []
        step = lambda *a: actions.append(a)
        for state in ("grade_only", "restore_only", "verify_only"):
            act(state, "continue", lambda: self.fail("model called"), step, step, step)
        self.assertEqual(actions, [(), ()])

    def test_missing_late_report_or_incident_cannot_unlock_the_next_model_call(self):
        from unittest.mock import patch
        from fixed import check_slot
        plan = dict(run="fixture", ids=["sample"], tasks={"sample":{}})
        for row in ({"status":"incomplete"}, {"status":"awaiting_grade"}, {"status":"not_started"},
                    {"status":"resolved","incident":"timeout","missing":[]},
                    {"status":"resolved","missing":["worker.json"]}):
            with patch("fixed.inspect_task", return_value=row), self.assertRaises(Problem):
                check_slot(self.root, self.root, plan, "sample")
        for status in ("empty_patch", "resolved", "unresolved"):
            row = dict(status=status, missing=[])
            with patch("fixed.inspect_task", return_value=row):
                self.assertEqual(check_slot(self.root, self.root, plan, "sample"), status)

    def test_a_frozen_spec_is_checked_again_immediately_before_its_dispatch(self):
        from fixed import check_spec_bytes
        from sealed_patch import sha
        path = self.root / "sample.json"
        task = {"instance_id":"sample","spec_sha256":sha(b"original")}
        path.write_bytes(b"original")
        check_spec_bytes(self.root, task)
        path.write_bytes(b"modified")
        with self.assertRaises(Problem):
            check_spec_bytes(self.root, task)

    def test_storage_and_pressure_reject_before_start(self):
        unit = 1024**3
        available(20*unit, 11*unit, 5000)
        for args in ((2*unit, 11*unit, 5000), (20*unit, 5*unit, 5000), (20*unit, 12*unit, 500)):
            with self.assertRaises(Problem):
                available(*args)

    def test_separate_runner_and_grader_environment(self):
        env = dict(PATH="/bin", LUKAS_LOCAL_API_KEY="fixture", OPENROUTER_API_KEY="other",
                   LUKAS_MODEL_CODE="wrong:model", GITHUB_TOKEN="not-real", NODE_OPTIONS="--expose-gc",
                   DATABASE_URL="not-real", AWS_ACCESS_KEY_ID="not-real", LUKAS_CONTAINER_NETZ="1",
                   SECRET="not-real", HOME=self.root.as_posix())
        grader = allowed_env(env)
        for name in ("LUKAS_LOCAL_API_KEY", "OPENROUTER_API_KEY", "GITHUB_TOKEN", "NODE_OPTIONS",
                     "DATABASE_URL", "AWS_ACCESS_KEY_ID", "SECRET", "LUKAS_MODEL_CODE"):
            self.assertNotIn(name, grader)
        self.assertEqual(grader["SWE_NETWORK_WHITELIST"], "off")
        self.assertEqual(grader["LUKAS_CONTAINER_NETZ"], "0")
        with self.assertRaises(Problem):
            allowed_env(env, inference=True)
        worker = allowed_env(dict(PATH="/bin", OPENROUTER_API_KEY="fixture"), inference=True)
        self.assertEqual(worker["LUKAS_LOCAL_API_KEY"], "fixture")
        self.assertEqual(worker["LUKAS_LOCAL_BASE_URL"], "https://openrouter.ai/api/v1")

    def test_only_issue_and_checkout_identity_reach_the_worker(self):
        from fixed import load_inputs
        import sys
        from types import SimpleNamespace
        from unittest.mock import patch
        row = dict(instance_id="sample", base_commit="a"*40, problem_statement="Write a test",
                   patch="private solution", test_patch="grader only", FAIL_TO_PASS=["hidden"],
                   extra_data={"private":True})
        data = SimpleNamespace(load_instances=lambda **kwargs: [row])
        with patch.dict(sys.modules, {"claw_swebench.dataset":data}):
            reduced = load_inputs("verified", ["sample"])["sample"]
            self.assertEqual(reduced, {k:row[k] for k in ("instance_id","base_commit","problem_statement")})
            self.assertEqual(row["patch"], "private solution")

    def test_same_cpu_and_image_for_both_sides(self):
        base = dict(Id="sha256:" + "1"*64, Architecture="amd64", Os="linux", Config={})
        self.assertEqual(confirm_image(base, base), base["Id"])
        for change in (dict(Architecture="arm64"), dict(Id="sha256:"+"2"*64), dict(Os="windows"),
                       dict(Config={"Volumes": {"/testbed": {}}})):
            with self.assertRaises(Problem):
                confirm_image(base, dict(base, **change))


if __name__ == "__main__":
    unittest.main()
