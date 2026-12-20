# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""These tests use generated plans, fake Docker output and no dataset."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import qualify as q
from sealed_patch import Problem, encode, sha, safe_write


class Controls(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.plan = "a"*64
        self.ids = ["synthetic__unit-1", "synthetic__unit-2"]
        self.tasks = {iid: dict(instance_id=iid, image_id="sha256:" + "c"*64,
                                script_sha256=sha(b"echo check"), grader="d"*64) for iid in self.ids}
        self.started = 0

    def fake(self, directory, iid, ok=True, interrupt=False):
        self.started += 1
        directory.mkdir(parents=True)
        for key, raw in {"patch.diff":b"test only\n", "eval.sh":b"echo check",
                         "test_output.txt":b">>>>> Start Test Output\nexample\n>>>>> End Test Output\n",
                         "report.json":encode({iid:dict(resolved=ok, patch_successfully_applied=True)})}.items():
            safe_write(directory / key, raw)
        if interrupt:
            raise OSError("interrupted")

    def verify(self, directory, iid):
        return q.check_outcome(iid, self.tasks[iid], directory, sha(b"test only\n"))

    def execute(self, maximum=1, launch=None, verify=True):
        return q.inspect(self.root, self.plan, self.ids, self.tasks, maximum,
                         launch or self.fake, self.verify if verify else None)

    def test_inventory_is_read_only_until_an_operator_starts_controls(self):
        result = self.execute(0, verify=False)
        self.assertEqual(result["status"], "HOLD")
        self.assertEqual((self.started, result["missing"]), (0, 2))
        self.assertEqual(list(self.root.iterdir()), [])
        self.assertFalse(result["authorizes_inference"])

    def test_matching_controls_and_read_only_recheck_without_relaunch(self):
        self.assertEqual(self.execute()["status"], "HOLD")
        report = self.execute()
        self.assertEqual((report["status"], report["passed"]), ("CONTROLS_PASSED", 2))
        self.assertEqual(self.execute(0, verify=False), report)
        self.assertEqual(self.execute(), report)
        self.assertEqual(self.started, 2)
        self.assertNotIn(b"test only", encode(report))
        self.assertNotIn(b"synthetic__unit", encode(report))

    def test_failure_is_preserved_and_stays_a_hold(self):
        run = lambda directory, iid: self.fake(directory, iid, ok=False)
        self.assertEqual(self.execute(2, run)["status"], "HOLD")
        self.assertEqual(self.execute(2)["blocked"], 2)
        self.assertEqual(self.started, 2)

    def test_command_exit_after_output_reuses_existing_files(self):
        run = lambda directory, iid: self.fake(directory, iid, interrupt=True)
        with self.assertRaises(OSError):
            self.execute(2, run)
        self.assertEqual(self.execute(0, verify=False)["blocked"], 1)
        self.assertEqual(self.execute(1)["passed"], 2)
        self.assertEqual(self.started, 2)

    def test_partial_control_can_be_verified_with_zero_new_evaluations(self):
        def interrupted(directory, iid):
            self.fake(directory, iid, interrupt=True)
        with self.assertRaises(OSError):
            self.execute(1, interrupted)
        review = self.execute(0, verify=True)
        self.assertEqual((review["passed"], review["missing"], self.started), (1, 1, 1))
        self.assertEqual(self.execute(0, verify=False), review)
        self.assertFalse(review["authorizes_inference"])

    def test_control_root_cannot_share_either_the_solver_or_its_artifacts(self):
        checkout = self.root / "agent"
        contract = checkout / "artifacts" / "id" / "contract.json"
        for root in (checkout, checkout / "aux", contract.parent / "test", contract.parent.parent / "sibling"):
            with self.assertRaises(Problem):
                q.separate(root, contract, checkout)
        # CI may place its disposable test directory inside a Git worktree.
        with patch.object(Path, "exists", return_value=False):
            q.separate(self.root / "control", contract, checkout)
        (self.root / ".git").mkdir()
        with self.assertRaises(Problem):
            q.separate(self.root / "control", contract, checkout)

    def test_identical_image_names_do_not_cover_a_changed_id_or_grading_script(self):
        def bad(directory, iid):
            self.fake(directory, iid)
            (directory / "eval.sh").write_bytes(b"edited")
        self.assertEqual(self.execute(2, bad)["blocked"], 2)
        self.tasks[self.ids[0]]["image_id"] = "sha256:" + "1"*64
        self.assertEqual(self.execute()["blocked"], 2)
        self.assertEqual(self.started, 2)

    def test_unknown_launch_outcome_never_restarts(self):
        def died(directory, iid):
            self.started += 1
            raise OSError("no report")
        with self.assertRaises(OSError):
            self.execute(1, died)
        self.assertEqual(self.execute(1)["blocked"], 1)
        self.assertEqual(self.started, 2)

    def test_corrupted_artifacts_plan_change_and_foreign_input(self):
        self.execute(2)
        log = next(self.root.rglob("test_output.txt"))
        original = log.read_bytes()
        log.write_bytes(original+b"edited")
        self.assertEqual(self.execute()["status"], "HOLD")
        log.write_bytes(original)
        self.plan = "f"*64
        with self.assertRaises(Problem):
            self.execute(2)
        self.assertEqual(self.started, 2)

    def test_avoid_reference_exposure_and_accidental_model_credentials(self):
        for name in ("OPENROUTER_API_KEY", "LUKAS_LOCAL_API_KEY", "HF_TOKEN", "NODE_OPTIONS"):
            with self.assertRaises(Problem):
                q.isolated({name:"dummy"})
        config = q.isolated({"PATH":"/bin", "DATABASE_URL":"dummy", "SWE_NETWORK_WHITELIST":"*"})
        self.assertNotIn("DATABASE_URL", config)
        self.assertEqual(config["HF_HUB_OFFLINE"], "1")
        self.assertEqual(config["SWE_NETWORK_WHITELIST"], "off")

    def test_parser_loss_and_ambiguous_success_are_not_cleared(self):
        iid = self.ids[0]
        report = {iid:dict(resolved=True, patch_successfully_applied=True,
                   tests_status={"FAIL_TO_PASS":{"success":["a"], "failure":[]},
                                 "PASS_TO_PASS":{"success":["b"], "failure":[]}})}
        self.assertTrue(q.all_targets(report, iid, ["a"], ["b"]))
        self.assertFalse(q.all_targets(report, iid, ["a","c"], ["b"]))
        self.assertFalse(q.all_targets(report, iid, ["a"], ["b","b"]))
        report[iid]["tests_status"]["FAIL_TO_PASS"]["failure"].append("c")
        self.assertFalse(q.all_targets(report, iid, ["a"], ["b"]))


if __name__ == "__main__":
    unittest.main()
