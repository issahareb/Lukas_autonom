# SPDX-License-Identifier: AGPL-3.0-only
"""Receipt and crash regressions. All actions and HTTP fixtures are local."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
from lukas_review.client import Profile, Session, ReviewHeld, encode, decode
from lukas_review.journal import Journal, Observation
from lukas_review.workspace import perform
from test_review import CATALOG, HELLO, TURN, call, local_fixture, reply

ARGS = {"ref": "REF-04"}
RESULT = '{"ref":"REF-04","status":"open"}'
TOOL = "check_status"
SAVE = {"filename": "output.txt", "text": "written once"}
FILES = [{"type":"function", "function":{"name":"save_result","description":"Save text",
          "parameters":{"type":"object","properties":{"filename":{"type":"string"},
          "text":{"type":"string"}},"required":["filename","text"]}}}]


def evidence(ticket):
    return Observation(ticket.action_id, ticket.challenge, TOOL, ARGS, "REF-04",
                       RESULT, "source-record-04-v7")


def answer(receipt, content=RESULT):
    return {"role":"tool", "content":content, "tool_call_id":"call_1", "receipt":receipt}


def crash_child(folder, port):
    # Exactly one host call. The count is separate from the workspace's no-overwrite check.
    root = Path(folder)
    journal = Journal(root, "crash-test")
    with Session(Profile("worker", port), "Save a file", FILES, journal=journal) as worker:
        worker.step({"role":"user","content":"Save a file"})
        op = journal.claim(worker.action_id, "save_result", SAVE, "results/output.txt")
        with (root / "dispatches").open("a") as log:
            log.write(op.action_id + "\n")
            log.flush()
            os.fsync(log.fileno())
        result = perform({"name":"save_result","args":SAVE}, root / "guest")
        if not result["ok"]:
            raise AssertionError("write failed")
        os._exit(73)  # Effect committed. No confirm(), no Python shutdown handlers.


class DurableActions(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.book = Journal(self.root, "run-01")

    def test_exact_approval_and_single_claim_across_connections(self):
        action = self.book.propose(0, TOOL, ARGS)
        self.assertEqual(Journal(self.root,"run-01").propose(0, TOOL, ARGS), action)
        with self.assertRaises(ReviewHeld):
            self.book.propose(0, TOOL, {"ref":"REF-03"})
        with self.assertRaises(ReviewHeld):
            self.book.claim(action, TOOL, {"ref":"REF-03"}, "REF-04")
        with self.assertRaises(ReviewHeld):
            Journal(self.root, "run-02").claim(action, TOOL, ARGS, "REF-04")

        def claim(_):
            try:
                return Journal(self.root, "run-01").claim(action, TOOL, ARGS, "REF-04")
            except ReviewHeld as exc:
                self.assertEqual(str(exc), "dispatch_blocked")
        with ThreadPoolExecutor(max_workers=4) as threads:
            self.assertEqual(sum(bool(x) for x in threads.map(claim, range(4))), 1)

    def test_executor_evidence_cannot_be_swapped_or_replayed(self):
        action = self.book.propose(0, TOOL, ARGS)
        ticket = self.book.claim(action, TOOL, ARGS, "REF-04")
        original = evidence(ticket)
        for changes in (dict(action_id="other"), dict(challenge="wrong"), dict(tool="another"),
                        dict(arguments={"ref":"REF-03"}), dict(destination="REF-03"),
                        dict(reference="")):
            with self.subTest(changes=changes), self.assertRaises(ReviewHeld):
                self.book.confirm(replace(original, **changes))
        self.assertEqual(self.book.pending(), ticket)
        with self.assertRaises(ReviewHeld):
            self.book.claim(action, TOOL, ARGS, "REF-04")
        token = self.book.confirm(original)
        self.assertEqual(self.book.verified(0, TOOL, ARGS, RESULT)[2], token)
        with self.assertRaises(ReviewHeld):
            self.book.confirm(original)
        with self.assertRaises(ReviewHeld):
            self.book.propose(0, TOOL, ARGS)

    def test_stale_content_right_id_stops_before_second_request(self):
        for kind in ("missing","changed","other-action","not-confirmed"):
            with self.subTest(kind=kind), local_fixture([call(TOOL,ARGS)]) as (port, requests):
                book = Journal(self.root, kind)
                with Session(Profile("synthetic", port), "Test", CATALOG, journal=book) as s:
                    s.step(TURN)
                    ticket = book.claim(s.action_id, TOOL, ARGS, "REF-04")
                    token = book.confirm(evidence(ticket)) if kind != "not-confirmed" else "0"*64
                    frame = answer(token)
                    if kind == "missing":
                        del frame["receipt"]
                    elif kind == "changed":
                        frame["content"] = '{"ref":"REF-03","status":"open"}'
                    elif kind == "other-action":
                        frame["receipt"] = "0"*64
                    with self.assertRaises(ReviewHeld):
                        s.step(frame)
                    self.assertEqual(len(requests), 1)

    def test_known_receipt_survives_model_switch_without_leaking_to_model(self):
        with local_fixture([call(TOOL,ARGS),reply("Resolved")]) as (port, requests):
            with Session(Profile("first", port), "Test", CATALOG, journal=self.book) as s:
                proposal = s.step(TURN)
                op = self.book.claim(s.action_id, TOOL, ARGS, "REF-04")
            # A trusted read-only check found the original executor receipt.
            book = Journal(self.root, "run-01")
            self.assertEqual(book.pending(), op)
            with self.assertRaisesRegex(ReviewHeld, "outcome_unknown"):
                book.reconcile(lambda action: None)
            self.assertEqual(book.pending(), op)
            token = book.reconcile({op.action_id: evidence(op)}.get)
            history = [TURN, proposal, {"role":"tool","tool_call_id":"call_1","content":RESULT}]
            with self.assertRaises(ReviewHeld):
                Session(Profile("next",port), "Test", CATALOG, journal=book)
            with self.assertRaises(ReviewHeld):
                Session(Profile("next",port), "Test", CATALOG,
                        history[:-1]+[history[-1] | {"content":"stale"}], journal=book)
            with Session(Profile("next",port), "Test", CATALOG, history, journal=book) as s:
                self.assertEqual(s.step({"role":"user","content":"Continue"})["content"], "Resolved")
            self.assertEqual(len(requests), 2)
            for secret in (op.action_id, op.challenge, token, "source-record-04-v7"):
                self.assertNotIn(secret, json.dumps(requests))

    def test_real_host_crash_after_effect_blocks_redispatch_on_restart(self):
        guest = self.root / "guest"
        guest.mkdir()
        self.assertTrue(perform({"name":"probe","args":{}}, guest)["ok"])
        with local_fixture([call("save_result",SAVE),call("save_result",SAVE)]) as (port,requests):
            child = subprocess.run([sys.executable, "-I", "-S", "-B", str(Path(__file__).resolve()),
                                    "crash", str(self.root), str(port)], timeout=15, capture_output=True)
            self.assertEqual(child.returncode, 73, child.stderr)
            book = Journal(self.root, "crash-test")
            op = book.pending()
            self.assertIsNotNone(op)
            with self.assertRaisesRegex(ReviewHeld, "outcome_unknown"):
                Session(Profile("different-model",port), "Save a file", FILES, journal=book)
            with self.assertRaises(ReviewHeld):
                book.claim(op.action_id, "save_result", SAVE, "results/output.txt")
            self.assertEqual(len(requests), 1)
            self.assertEqual((self.root / "dispatches").read_text().splitlines(), [op.action_id])
            probe = {"name":"inspect_save", "args":{"destination_hash":op.destination_hash,
                                                     "arguments_hash":op.arguments_hash}}
            self.assertEqual(perform(probe, guest), {"ok":True,"observation":"matches"})
            self.assertEqual((guest / "results"/"output.txt").read_text(), SAVE["text"])
            self.assertEqual(book.pending(), op)
            (guest / "results"/"output.txt").write_text("different")
            self.assertEqual(perform(probe, guest)["observation"], "differs")
            (guest / "results"/"output.txt").unlink()
            self.assertEqual(perform(probe, guest)["observation"], "absent")
            self.assertEqual(book.pending(), op)

    def test_workspace_output_is_bound_to_guest_request(self):
        from lukas_review.journal import digest
        guest = self.root / "guest"
        guest.mkdir()
        self.assertTrue(perform({"name":"probe","args":{}}, guest)["ok"])
        action = self.book.propose(0, "save_result", SAVE)
        ticket = self.book.claim(action, "save_result", SAVE, "results/output.txt")
        response = perform({"name":"save_result","args":SAVE,"action":action,
                            "challenge":ticket.challenge}, guest)
        self.assertEqual(response["action"], ticket.action_id)
        self.assertEqual(response["challenge"], ticket.challenge)
        self.assertEqual(response["args_hash"], ticket.arguments_hash)
        self.assertEqual(digest(response["target"]), ticket.destination_hash)
        self.assertEqual(response["result"]["path"], response["target"])
        self.assertTrue(response["result"]["ok"])

    def test_repeat_tool_ids_do_not_transfer_authority(self):
        with local_fixture([call(TOOL,ARGS),call(TOOL,ARGS)]) as (port,requests):
            with Session(Profile("synthetic",port), "Test", CATALOG, journal=self.book) as worker:
                worker.step(TURN)
                first = self.book.claim(worker.action_id, TOOL, ARGS, "REF-04")
                token = self.book.confirm(evidence(first))
                second = worker.step(answer(token))
                self.assertNotEqual(worker.action_id, first.action_id)
                next_op = self.book.claim(worker.action_id, TOOL, ARGS, "REF-04")
                self.book.confirm(replace(evidence(next_op), reference="source-record-04-v8"))
                replay = answer(token)
                replay["tool_call_id"] = second["tool_calls"][0]["id"]
                with self.assertRaisesRegex(ReviewHeld, "unverified_receipt"):
                    worker.step(replay)
                self.assertEqual(len(requests), 2)

    def test_unbound_jsonl_rejected_before_provider(self):
        with local_fixture([]) as (port, requests):
            res = subprocess.run([sys.executable, "-I", "-S", "-B", str(BASE / "review.py"),
                                  "--port", str(port), "--model", "test", "--max-calls", "2"],
                                 input=encode(HELLO)+encode(TURN), capture_output=True, timeout=10)
            self.assertEqual(res.returncode, 2)
            self.assertEqual(decode(res.stdout)["hold"], "journal_required")
            self.assertFalse(requests)


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "crash":
        crash_child(sys.argv[2], int(sys.argv[3]))
    else:
        unittest.main()
