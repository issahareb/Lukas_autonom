# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Optional end-to-end loopback test of an external gateway using a fake marker.

Requires an absolute path to a trusted Caddy binary. No external API or account.
"""

import http.client
import json
import socket
import subprocess
import sys
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
from lukas_review.journal import Journal, Observation
from lukas_review.client import Profile, ReviewHeld, Session
from test_review import HELLO, TURN, call, local_fixture, reply

if (
    len(sys.argv) != 2
    or not Path(sys.argv[1]).is_absolute()
    or not Path(sys.argv[1]).is_file()
):
    raise SystemExit("Pass an absolute path to an installed Caddy executable.")
BINARY = sys.argv.pop()
MARKER = "local-fixture-never-a-real-token-72"
ROUTE = "/v1/chat/completions"


@contextmanager
def gateway(upstream, has_key=True):
    with socket.socket() as test:
        test.bind(("127.0.0.1", 0))
        port = test.getsockname()[1]
    with tempfile.TemporaryDirectory() as work:
        folder = Path(work)
        config = (BASE / "reviewer.Caddyfile").read_text(encoding="utf-8")
        config = config.replace("127.0.0.1:4141", f"127.0.0.1:{port}").replace(
            "https://api.example.invalid", f"http://127.0.0.1:{upstream}"
        )
        path = folder / "Caddyfile"
        path.write_text(config, encoding="utf-8")
        env = {
            "HOME": work,
            "TMPDIR": work,
            "XDG_CONFIG_HOME": work,
            "XDG_DATA_HOME": work,
        }
        if has_key:
            env["OWNER_MODEL_KEY"] = MARKER
        with (folder / "gateway.log").open("wb") as file:
            server = subprocess.Popen(
                [BINARY, "run", "--adapter", "caddyfile", "--config", str(path)],
                stdout=file,
                stderr=file,
                cwd=work,
                env=env,
                stdin=subprocess.DEVNULL,
            )
            try:
                for _ in range(100):
                    if server.poll() is not None:
                        raise AssertionError("gateway exited")
                    try:
                        with socket.create_connection(("127.0.0.1", port), timeout=0.3):
                            break
                    except OSError:
                        try:
                            server.wait(timeout=0.1)
                        except subprocess.TimeoutExpired:
                            pass
                else:
                    raise AssertionError("no loopback listener")
                yield port
            finally:
                if server.poll() is None:
                    server.terminate()
                try:
                    server.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    server.kill()
                    server.wait()
        if MARKER.encode() in (folder / "gateway.log").read_bytes():
            raise AssertionError("unexpected marker in local gateway log")


class OwnGateway(unittest.TestCase):
    def test_gateway_supplies_credentials_after_the_worker_boundary(self):
        with (
            local_fixture(
                [
                    call("check_status", {"ref": "REF-04"}),
                    reply("This job is open."),
                    503,
                ]
            ) as (remote, requests),
            gateway(remote) as port,
        ):
            profile = Profile("review-model", port, "gateway", True, max_calls=3)
            folder = tempfile.TemporaryDirectory()
            self.addCleanup(folder.cleanup)
            book = Journal(folder.name, "gateway-check")
            with Session(profile, HELLO["policy"], HELLO["tools"], journal=book) as operator:
                first = operator.step(TURN)
                self.assertEqual(
                    first["tool_calls"][0]["function"]["name"], "check_status"
                )
                op = book.claim(operator.action_id, "check_status", {"ref":"REF-04"}, "REF-04")
                receipt = book.confirm(Observation(op.action_id, op.challenge, op.tool,
                                       {"ref":"REF-04"}, "REF-04", "Job open.", "test-04"))
                final = operator.step(
                    {
                        "role": "tool",
                        "tool_call_id": first["tool_calls"][0]["id"],
                        "content": "Job open.", "receipt": receipt,
                    }
                )
                self.assertEqual(final["content"], "This job is open.")
                self.assertEqual(operator.stats["calls"], 2)
                self.assertNotIn(MARKER, json.dumps([first, final, operator.stats]))
                self.assertEqual(len(requests), 2)
                with self.assertRaises(ReviewHeld) as held:
                    operator.step(TURN)
                self.assertNotIn(MARKER, str(held.exception))
                self.assertEqual(len(requests), 3)
                for data in requests:
                    headers = {k.lower(): v for k, v in data["headers"].items()}
                    self.assertEqual(headers["authorization"], "Bearer " + MARKER)
                    self.assertEqual(data["path"], ROUTE)
                    self.assertNotIn(MARKER, json.dumps(data["body"]))

    def test_gateway_rejects_browser_identity_overrides_bad_paths_and_missing_key(self):
        with local_fixture([]) as (remote, requests):
            for has_key in [True, False]:
                with gateway(remote, has_key) as port:
                    for method, path, extra in (
                        [
                            ("GET", ROUTE, {}),
                            ("POST", ROUTE + "?more", {}),
                            ("POST", "/elsewhere", {}),
                            ("POST", ROUTE, {"Origin": "https://example.test"}),
                            ("POST", ROUTE, {"Sec-Fetch-Site": "cross-site"}),
                            ("POST", ROUTE, {"Cookie": "id=fake"}),
                            ("POST", ROUTE, {"Content-Type": "text/plain"}),
                            ("POST", ROUTE, {"Authorization": "Bearer wrong"}),
                        ]
                        if has_key
                        else [("POST", ROUTE, {})]
                    ):
                        with self.subTest(
                            method=method, path=path, extra=extra, has_key=has_key
                        ):
                            connection = http.client.HTTPConnection(
                                "127.0.0.1", port, timeout=4
                            )
                            try:
                                connection.request(
                                    method,
                                    path,
                                    body="{}",
                                    headers={
                                        "Content-Type": "application/json",
                                        **extra,
                                    },
                                )
                                response = connection.getresponse()
                                self.assertEqual(response.status, 403)
                                self.assertNotIn(MARKER.encode(), response.read())
                            finally:
                                connection.close()
            self.assertFalse(requests)


if __name__ == "__main__":
    unittest.main()
