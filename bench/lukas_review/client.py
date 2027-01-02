# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Host-side bridge to the shared L.U.K.A.S. loop. No SDK or key store."""

import hashlib
import hmac
import json
import secrets
import queue
import re
import shutil
import subprocess
import threading
import weakref
from dataclasses import asdict, dataclass
from pathlib import Path

from .journal import Journal, ReviewHeld, require

ROOT = Path(__file__).resolve().parents[2]
LIMIT = 2_000_000


def _unique(items):
    result = dict(items)
    require(len(items) == len(result), "ambiguous_json")
    return result


def decode(raw):
    try:
        return json.loads(
            raw, object_pairs_hook=_unique, parse_constant=lambda _: require(False)
        )
    except (ValueError, TypeError, RecursionError):
        raise ReviewHeld("invalid_json") from None


def encode(data):
    try:
        wire = json.dumps(
            data, ensure_ascii=False, allow_nan=False, separators=(",", ":")
        ).encode()
    except (ValueError, TypeError, RecursionError):
        raise ReviewHeld("invalid_json") from None
    require(len(wire) <= LIMIT, "input_limit")
    return wire + b"\n"


@dataclass(frozen=True)
class Profile:
    model: str
    port: int = 11434
    mode: str = "local"
    allow_paid: bool = False
    max_calls: int = 16
    max_output_tokens: int = 2048
    timeout_seconds: int = 90
    seed: int | None = None
    temperature: float | None = None

    def __post_init__(self):
        require(
            self.seed is None
            or (type(self.seed) is int and 0 <= self.seed <= 4294967295),
            "invalid_seed",
        )
        require(
            self.temperature is None
            or (type(self.temperature) in (int, float) and 0 <= self.temperature <= 2),
            "invalid_temperature",
        )
        require(
            isinstance(self.model, str)
            and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_:./-]{0,127}", self.model)
            and not re.match(r"(?i:sk-|ghp_|github_pat_|xai-|AIza)", self.model),
            "invalid_model_alias",
        )
        require(
            (self.mode == "local" and self.allow_paid is False)
            or (self.mode == "gateway" and self.allow_paid is True),
            "confirm_gateway",
        )
        for value, minimum, maximum in [
            (self.port, 1024, 65535),
            (self.max_calls, 1, 200),
            (self.max_output_tokens, 1, 32768),
            (self.timeout_seconds, 1, 600),
        ]:
            require(type(value) is int and minimum <= value <= maximum, "invalid_limit")


def _stop(process):
    if process.poll() is None:
        process.kill()
    process.wait()
    for pipe in (process.stdin, process.stdout):
        try:
            pipe.close()
        except OSError:
            pass


class Session:
    """One bounded worker and one pending decision at a time. Always close after a task."""

    def __init__(self, profile, policy, tools, history=None, *, journal=None):
        require(
            type(profile) is Profile
            and isinstance(policy, str)
            and isinstance(tools, list)
        )
        require(journal is None or type(journal) is Journal, "invalid_journal")
        self.journal = journal
        self._key = secrets.token_bytes(32)
        self._pending = None
        self._slot = 0
        # History is not an alternate ingress for raw tool results.
        checked = []
        for item in history or []:
            require(type(item) is dict, "invalid_history")
            if item.get("role") == "tool":
                checked.append(self._result(item, history=True))
            else:
                require(self._pending is None, "tool_result_required")
                if item.get("role") == "assistant" and item.get("tool_calls"):
                    self._remember(item, history=True)
                checked.append(item)
        if journal:
            journal.resume(self._slot)
        if self._pending:
            # An open historical tool may be resumed only after host reconciliation.
            raise ReviewHeld("verified_history_required")
        self._profile = profile
        self._lock = threading.Lock()
        self._stats = None
        init = {
            **asdict(profile),
            "policy": policy,
            "tools": tools,
            "history": checked,
            "receipt_key": self._key.hex(),
        }
        node = shutil.which("node")
        require(node and Path(node).is_absolute(), "node_required")
        script = ROOT / "bench/agent.mjs"
        cmd = [
            node,
            "--no-warnings",
            "--experimental-strip-types",
            "--permission",
            "--allow-fs-read=" + str(script),
            "--allow-fs-read=" + str(ROOT / "lib/lukas-core"),
            str(script),
        ]
        # Never pass the evaluator's provider, Git, proxy, Docker, project, shell
        # or cloud environment to the model worker. Only inherited pipes cross.
        try:
            self._proc = subprocess.Popen(
                cmd,
                cwd=ROOT,
                env={"LANG": "C.UTF-8", "TZ": "UTC"},
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                close_fds=True,
                shell=False,
            )
        except OSError:
            raise ReviewHeld("node_unavailable") from None
        self._dispose = weakref.finalize(self, _stop, self._proc)
        try:
            require(self._exchange(init, 20) == {"ready": True}, "agent_not_ready")
        except BaseException:
            self.close()
            raise

    @property
    def stats(self):
        return None if self._stats is None else self._stats.copy()

    def _exchange(self, message, timeout):
        require(self._dispose.alive, "session_closed")
        wire = encode(message)
        answers = queue.Queue(maxsize=1)

        def exchange():
            try:
                self._proc.stdin.write(wire)
                self._proc.stdin.flush()
                answers.put(self._proc.stdout.readline(LIMIT + 1))
            except (OSError, ValueError):
                answers.put(b"")

        # A local hang or an unterminated frame must not block a benchmark forever.
        thread = threading.Thread(target=exchange, daemon=True)
        thread.start()
        try:
            raw = answers.get(timeout=timeout)
        except queue.Empty:
            self.close()
            raise ReviewHeld("outcome_unknown") from None
        require(
            raw.endswith(b"\n") and len(raw) <= LIMIT, "check_worker_and_node_version"
        )
        reply = decode(raw)
        require(type(reply) is dict, "invalid_worker_reply")
        stats = reply.get("stats")
        if stats is not None:
            require(
                type(stats) is dict
                and set(stats)
                == {
                    "calls",
                    "prompt_tokens",
                    "completion_tokens",
                    "unmeasured",
                    "repairs",
                }
                and all(
                    v is None or (type(v) is int and v >= 0) for v in stats.values()
                ),
                "invalid_accounting",
            )
            self._stats = stats
        if "hold" in reply:
            reason = reply["hold"]
            raise ReviewHeld(
                reason
                if isinstance(reason, str) and re.fullmatch(r"[a-z0-9_]{1,48}", reason)
                else "held"
            )
        return reply

    @property
    def action_id(self):
        return self._pending[0] if self._pending else None

    def _remember(self, message, *, history=False):
        calls = message["tool_calls"]
        require(type(calls) is list and len(calls) == 1 and type(calls[0]) is dict,
                "invalid_tool")
        call = calls[0]
        fn = call.get("function")
        require(type(fn) is dict and type(call.get("id")) is str
                and type(fn.get("name")) is str and type(fn.get("arguments")) is str,
                "invalid_tool")
        args = decode(fn["arguments"])
        require(type(args) is dict, "invalid_tool")
        require(self.journal is not None, "journal_required")
        action = None if history else self.journal.propose(self._slot, fn["name"], args)
        self._pending = (action, call["id"], fn["name"], fn["arguments"])

    def _result(self, item, *, history=False):
        require(self._pending is not None and type(item) is dict
                and item.get("role") == "tool" and item.get("tool_call_id") == self._pending[1]
                and type(item.get("content")) is str, "tool_result_required")
        fields = {"role", "tool_call_id", "content"}
        require(set(item) == (fields if history else fields | {"receipt"}), "receipt_required")
        expected, call_id, tool, raw = self._pending
        action, destination, receipt = self.journal.verified(self._slot, tool, decode(raw), item["content"])
        if not history:
            require(action == expected and item["receipt"] == receipt, "unverified_receipt")
        # Only this private envelope crosses the worker pipe. Neither the host
        # receipt nor the per-process key goes into provider-facing messages.
        payload = [action, destination, call_id, tool, raw, item["content"]]
        mac = hmac.new(self._key, encode(payload)[:-1], hashlib.sha256).hexdigest()
        self._slot += 1
        self._pending = None
        return {key: item[key] for key in fields} | {
            "proof": {"action": action, "destination": destination, "mac": mac}
        }

    def step(self, message):
        require(self._lock.acquire(blocking=False), "busy")
        try:
            require(type(message) is dict)
            if self._pending or message.get("role") == "tool":
                message = self._result(message)
            reply = self._exchange(message, self._profile.timeout_seconds * 2 + 10)
            require(
                set(reply) == {"message", "stats"} and type(reply["message"]) is dict,
                "invalid_reply",
            )
            if reply["message"].get("tool_calls"):
                self._remember(reply["message"])
            return reply["message"]
        except BaseException:
            self.close()
            raise
        finally:
            self._lock.release()

    def close(self):
        self._dispose()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()
