# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Run a complete tool round against our own synthetic loopback server."""

import json
import os
import subprocess
import sys
import threading
import unittest
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
from lukas_review.client import Profile, ReviewHeld, Session, decode, encode


def offline_host_check(event, args):
    """Catch incidental provider connections and subprocesses in optional host checks."""
    if event == "subprocess.Popen" and (
        Path(args[0]).name not in ("node", "node.exe")
        or args[3] != {"LANG": "C.UTF-8", "TZ": "UTC"}
        or "--permission" not in args[1]
        or args[1][-1] != str(BASE / "agent.mjs")
    ):
        raise RuntimeError("Unexpected subprocess")
    if event in {"socket.connect", "socket.getaddrinfo", "os.system"}:
        raise RuntimeError("Network disabled")


def call(name, args, ref="call_1"):
    return {
        "role": "assistant",
        "content": None,
        "tool_calls": [
            {
                "id": ref,
                "type": "function",
                "function": {"name": name, "arguments": json.dumps(args)},
            }
        ],
    }


def reply(text):
    return {"role": "assistant", "content": text}


@contextmanager
def local_fixture(steps):
    requests = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            data = decode(self.rfile.read(int(self.headers["Content-Length"])))
            requests.append(
                {"path": self.path, "body": data, "headers": dict(self.headers)}
            )
            if len(requests) > len(steps):
                self.send_error(400)
                return
            action = steps[len(requests) - 1]
            if isinstance(action, int):
                self.send_error(action, "private-failure-diagnostic")
                return
            message = action(data) if callable(action) else action
            body = encode(
                {
                    "choices": [
                        {
                            "message": message,
                            "finish_reason": "tool_calls"
                            if "tool_calls" in message
                            else "stop",
                        }
                    ],
                    "usage": {"prompt_tokens": 12, "completion_tokens": 4},
                }
            )
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        worker = threading.Thread(
            target=server.serve_forever, args=(0.02,), daemon=True
        )
        worker.start()
        try:
            yield server.server_port, requests
        finally:
            server.shutdown()
            worker.join()


CATALOG = [
    {
        "type": "function",
        "function": {
            "name": "check_status",
            "description": "Look up a simulated job",
            "parameters": {
                "type": "object",
                "properties": {"ref": {"type": "string"}},
                "required": ["ref"],
            },
        },
    }
]
HELLO = {"policy": "Use supplied records only.", "tools": CATALOG}
TURN = {"role": "user", "content": "Look up REF-04."}


class PublicBridge(unittest.TestCase):
    def run_driver(self, frames, port, *flags):
        cmd = [
            sys.executable,
            "-I",
            "-S",
            "-B",
            str(BASE / "review.py"),
            "--port",
            str(port),
            "--max-calls",
            "4",
            "--model",
            "review",
            *flags,
        ]
        with patch.dict(
            os.environ,
            {
                "OPENAI_API_KEY": "fake-test-credential",
                "OPENROUTER_API_KEY": "fake-test-credential",
                "NODE_OPTIONS": "--not-a-real-option",
                "LUKAS_LOCAL_BASE_URL": "https://example.test",
                "HTTPS_PROXY": "http://127.0.0.1:1",
                "HTTP_PROXY": "http://127.0.0.1:1",
            },
        ):
            return subprocess.run(
                cmd,
                check=False,
                timeout=30,
                input=b"".join(encode(frame) for frame in frames),
                capture_output=True,
            )

    def test_complete_local_tool_round_and_private_gateway_alias(self):
        for flags in [(), ("--gateway", "--allow-paid")]:
            with local_fixture(
                [call("check_status", {"ref": "REF-04"}), reply("This job is open.")]
            ) as (port, requests):
                res = self.run_driver(
                    [
                        HELLO,
                        TURN,
                        {
                            "role": "tool",
                            "tool_call_id": "call_1",
                            "content": "Job open.",
                        },
                    ],
                    port,
                    *flags,
                )
                self.assertEqual(res.returncode, 0)
                ready, first, last = map(decode, res.stdout.splitlines())
                self.assertEqual(ready, {"ready": True, "schema": "lukas.agent.v1"})
                self.assertEqual(first["message"]["tool_calls"][0]["id"], "call_1")
                self.assertEqual(last["message"], reply("This job is open."))
                self.assertEqual(last["stats"]["calls"], 2)
                self.assertEqual(last["stats"]["prompt_tokens"], 24)
                self.assertEqual(len(requests), 2)
                self.assertEqual(
                    requests[1]["body"]["messages"][-1]["content"], "Job open."
                )
                for req in requests:
                    self.assertEqual(req["path"], "/v1/chat/completions")
                    self.assertNotIn("Authorization", req["headers"])
                self.assertNotIn(
                    b"fake-test-credential", res.stdout + res.stderr + encode(requests)
                )

    def test_no_contact_during_setup_or_on_routing_overrides(self):
        with local_fixture([]) as (port, requests):
            for args in [
                ("--gateway",),
                ("--allow-paid",),
                ("--api-key", "fake-test-credential"),
            ]:
                res = self.run_driver([HELLO, TURN], port, *args)
                self.assertEqual(res.returncode, 2)
                self.assertNotIn(b"fake-test-credential", res.stderr + res.stdout)
            self.assertEqual(self.run_driver([HELLO], port).returncode, 0)
            for msg in [
                HELLO | {"port": 8080},
                HELLO | {"url": "http://example.test"},
                HELLO | {"api_key": "test"},
            ]:
                self.assertEqual(self.run_driver([msg, TURN], port).returncode, 2)
            self.assertEqual(requests, [])

    def test_failure_is_closed_and_no_raw_provider_text_can_reach_an_error(self):
        with local_fixture([503, reply("unexpected retry")]) as (port, requests):
            with Session(Profile("test", port), "Synthetic example.", CATALOG) as s:
                with self.assertRaisesRegex(ReviewHeld, "^http_503$"):
                    s.step(TURN)
                self.assertEqual(s.stats["unmeasured"], 1)
                self.assertIsNone(s.stats["prompt_tokens"])
                with self.assertRaises(ReviewHeld):
                    s.step(TURN)
                self.assertIsNotNone(s._proc.poll())
            self.assertEqual(len(requests), 1)

    def test_driver_preserves_failed_request_accounting_and_incomplete_tool(self):
        for response, hold, missing in [
            (503, "http_503", 1),
            (call("check_status", {"ref": "REF-04"}), "tool_result_required", 0),
        ]:
            with self.subTest(hold=hold), local_fixture([response]) as (port, requests):
                run = self.run_driver([HELLO, TURN], port)
                self.assertEqual(len(requests), 1)
                self.assertEqual(run.returncode, 2)
                result = decode(run.stdout.splitlines()[-1])
                self.assertEqual(result["hold"], hold)
                self.assertEqual(result["stats"]["calls"], 1)
                self.assertEqual(result["stats"]["unmeasured"], missing)
                self.assertNotIn(b"private-failure-diagnostic", run.stdout + run.stderr)

    def test_reject_ambiguous_frames_and_ids(self):
        with self.assertRaises(ReviewHeld):
            decode(b'{"port": 1,"port": 2}')
        with self.assertRaises(ReviewHeld):
            encode({"value": float("nan")})
        with local_fixture([call("check_status", {"ref": "REF-04"})]) as (
            port,
            requests,
        ):
            with Session(Profile("test", port), "Synthetic example.", CATALOG) as s:
                s.step(TURN)
                with self.assertRaisesRegex(ReviewHeld, "^tool_result_required$"):
                    s.step(
                        {
                            "role": "tool",
                            "tool_call_id": "wrong",
                            "content": "private-result",
                        }
                    )
            self.assertEqual(len(requests), 1)


if __name__ == "__main__":
    unittest.main()
