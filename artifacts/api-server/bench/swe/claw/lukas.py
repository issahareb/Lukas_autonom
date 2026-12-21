# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Claw-SWE-Bench adapter for L.U.K.A.S.

Lukas' agent loop (model routing, prompt cache, result compaction, loop
detection, adaptive reasoning depth, finish gate) runs on the host as a single
Node bundle. Its tools run inside the SWE-bench container via `docker exec`,
so the task container itself never needs network access.

Environment:
  LUKAS_CODER        path to lukas-coder.mjs (built by lukas/setup.sh, or by
                     bench/swe/build-coder.mjs in the Lukas repository)
  LUKAS_NODE_BIN     node binary (default: node)
  LUKAS_MODEL_CODE   model spec, e.g. openai:gpt-6.1-sol or local:deepseek/deepseek-v4.1-flash
                     (local: = any OpenAI-compatible endpoint via LUKAS_LOCAL_BASE_URL / LUKAS_LOCAL_API_KEY)
  LUKAS_CONTAINER_NETWORK  "1" gives the task container network access (default: none)

Reasoning effort: by default Lukas sends none and raises it to "high" only after
failed rounds. Pass --reasoning_effort xhigh to run_infer.py (as the leaderboard
claws were configured) and every model call uses that fixed effort instead.
Model: --model with a provider prefix (openai:..., local:...) is used as is. A
plain OpenRouter slug such as deepseek/deepseek-v4.1-flash - the form the other
claws take - becomes local:<slug> unless LUKAS_MODEL_CODE is set. The shared
OPENROUTER_BASE_URL / OPENROUTER_API_KEY serve as LUKAS_LOCAL_BASE_URL /
LUKAS_LOCAL_API_KEY when those are not set.

Network: the model is called from the host, so the task container needs no
network at all. With the bench's netlock off (SWE_NETWORK_WHITELIST=off) the
container is started with --network none - stricter than the leaderboard
runs, whose agents could reach exactly one host (openrouter.ai).
"""
import json
import logging
import os
import subprocess
import time
import tempfile
from pathlib import Path

from claw_swebench.claws.base import BaseClawAdapter, decode_output
from claw_swebench.types import AgentResult

logger = logging.getLogger(__name__)

RESULT_PREFIX = "[LUKAS RESULT] "
DEFAULT_CODER = Path(__file__).resolve().parents[2] / "lukas" / "lukas-coder.mjs"


def unique_pairs(items):
    result = dict(items)
    if len(result) != len(items):
        raise ValueError("Duplicate coder result field")
    return result


def decode_result(stdout):
    lines = [line[len(RESULT_PREFIX):] for line in stdout.splitlines() if line.startswith(RESULT_PREFIX)]
    if len(lines) != 1:
        return {}
    try:
        value = json.loads(lines[0], object_pairs_hook=unique_pairs)
        if isinstance(value, dict) and isinstance(value.get("finish"), str) and isinstance(value.get("usage", {}), dict):
            return value
    except (ValueError, RecursionError):
        pass
    return {}


class LukasAdapter(BaseClawAdapter):

    name = "lukas"

    def __init__(self, model: str, timeout: int, max_turns: int | None = None,
                 reasoning_effort: str | None = None):
        super().__init__(model, timeout, max_turns)
        self.reasoning_effort = reasoning_effort
        self.coder = Path(os.environ.get("LUKAS_CODER", str(DEFAULT_CODER)))
        if not self.coder.exists():
            raise FileNotFoundError(
                f"lukas-coder.mjs not found: {self.coder} (run: bash lukas/setup.sh, or set LUKAS_CODER)")
        self.node = os.environ.get("LUKAS_NODE_BIN", "node")

    def container_run_args(self, instance_id: str) -> list[str]:
        whitelist = os.environ.get("SWE_NETWORK_WHITELIST", "openrouter.ai").strip().lower()
        network = os.environ.get("LUKAS_CONTAINER_NETWORK", os.environ.get("LUKAS_CONTAINER_NETZ"))
        if whitelist in ("", "off") and network != "1":
            return ["--network", "none"]
        return []

    def send_task(
        self,
        prompt: str,
        agent_id: str,
        container_name: str,
        artifact_dir: Path | None = None,
        instance_id: str | None = None,
    ) -> AgentResult:
        work = (artifact_dir or Path("/tmp") / agent_id) / "lukas"
        task, root = work.parent, work.parent.parent
        guarded = getattr(self, "_guarded_task", None) == task
        historical = (os.environ.get("CLAW_LEGACY_RETRY") == "1" and
                      os.environ.get("CLAW_SINGLE_PASS") == "0")
        if not guarded:
            markers = [root / ".guard.lock", root / "contract.json", task / "intent.json",
                       task / "dispatch.json", task / "grading.json"]
            if historical:
                markers.append(root / ".shell-pass")
            if any(path.exists() or path.is_symlink() for path in markers):
                raise FileExistsError("Reserved task. Use the original guarded runner.")
        if (work.exists() and not guarded and historical and not work.is_symlink()
                and (root / ".historical-run").is_dir() and not (root / ".historical-run").is_symlink()):
            # Only the historical adaptive runner can dispatch another attempt.
            artifact_dir = Path(tempfile.mkdtemp(prefix="legacy-retry-", dir=work.parent))
            work = artifact_dir / "lukas"
        work.mkdir(mode=0o700, parents=True, exist_ok=False)
        prompt_file = work / "prompt.txt"
        prompt_file.write_text(prompt, encoding="utf-8")
        stdout_path = artifact_dir / "agent_stdout.log" if artifact_dir else None
        stderr_path = artifact_dir / "agent_stderr.log" if artifact_dir else None

        env = dict(os.environ)
        if self.model and ":" in self.model:
            env["LUKAS_MODEL_CODE"] = self.model
        elif self.model and self.model != "lukas-code" and not env.get("LUKAS_MODEL_CODE"):
            env["LUKAS_MODEL_CODE"] = f"local:{self.model}"
        for target, source in (("LUKAS_LOCAL_BASE_URL", "OPENROUTER_BASE_URL"),
                               ("LUKAS_LOCAL_API_KEY", "OPENROUTER_API_KEY")):
            if not env.get(target) and env.get(source):
                env[target] = env[source]
        credential = getattr(self, "_host_credential", None)
        if credential:
            env["LUKAS_LOCAL_BASE_URL"] = "https://openrouter.ai/api/v1"
            env["LUKAS_LOCAL_API_KEY"] = credential
            env["CLAW_SINGLE_PASS"] = "1"
        if self.reasoning_effort:
            env["LUKAS_SWE_REASONING_EFFORT"] = self.reasoning_effort
        # Leave the agent a minute to converge before the hard kill.
        agent_timeout = max(60, int(self.timeout) - 60)
        cmd = [
            self.node, str(self.coder),
            "--container", container_name,
            "--prompt-file", str(prompt_file),
            "--out", str(work),
            "--workdir", "/testbed",
            "--timeout", str(agent_timeout),
        ]
        if self.max_turns:
            cmd += ["--max-turns", str(self.max_turns)]

        start = time.time()
        timed_out = False
        try:
            proc = subprocess.run(cmd, capture_output=True, env=env, timeout=self.timeout + 120)
            stdout, stderr, code = decode_output(proc.stdout), decode_output(proc.stderr), proc.returncode
        except subprocess.TimeoutExpired as e:
            timed_out = True
            stdout, stderr, code = decode_output(e.stdout), decode_output(e.stderr), -1
        duration = time.time() - start
        if stdout_path:
            stdout_path.write_text(stdout or "")
        if stderr_path:
            stderr_path.write_text(stderr or "")

        result = decode_result(stdout or "")
        finish = ("timeout" if timed_out else
                  "process_error" if code else result.get("finish") or "invalid_result")
        if finish == "timeout":
            timed_out = True
        return AgentResult(
            success=code == 0 and not timed_out and finish == "stop",
            timeout=timed_out,
            exit_code=code,
            finish_reason="stop" if finish == "stop" else finish,
            stdout_path=stdout_path,
            stderr_path=stderr_path,
            session_id=None,
            duration_seconds=round(duration, 1),
            usage=result.get("usage") or {},
        )

    def backup_session(self, agent_id: str, dest: Path) -> None:
        # transcript.jsonl and result.json are already written into the artifact dir.
        return None
