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
OPENROUTER_API_KEY is only selected for the exact official API URL. Use
an explicit LUKAS_LOCAL_BASE_URL for a keyless local server.

Network: the model is called from the host, so the task container needs no
network at all. With the bench's netlock off (SWE_NETWORK_WHITELIST=off) the
container is started with --network none - stricter than the leaderboard
runs, whose agents could reach exactly one host (openrouter.ai).
"""
import json
import logging
import re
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


MODEL_GATEWAY = "https://openrouter.ai/api/v1"
RUNTIME = (
    "PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "TZ", "XDG_RUNTIME_DIR", "DOCKER_HOST",
    "DOCKER_CONFIG", "CLAW_SINGLE_PASS", "LUKAS_SWE_MAX_OUTPUT", "LUKAS_SWE_DENKWEG",
    "LUKAS_SWE_KONTEXT", "LUKAS_SWE_REFLEXION_RUNDEN", "LUKAS_SWE_WIEDERHOL_MS",
    "LUKAS_CONTEXT_MAX_CHARS", "LUKAS_CONTEXT_OBERGRENZE", "LUKAS_TURN_TOKEN_BUDGET",
    "LUKAS_TURN_MAX_MINUTEN", "LUKAS_LOCAL_TIMEOUT_MS", "LUKAS_SWE_REASONING_EFFORT",
    "LUKAS_SPEND_ACCOUNT", "LUKAS_FREE_LOCAL_ROUTE", "LUKAS_MAX_TOOL_ROUNDS",
)
PROVIDER_KEYS = {
    "openai": ("AI_INTEGRATIONS_OPENAI_API_KEY", "OPENAI_API_KEY"),
    "google": ("GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY"),
    "anthropic": ("ANTHROPIC_API_KEY",),
}


def coder_environment(source, requested, effort, credential):
    """Start from an empty child environment. Pair a credential with one selected route."""
    env = {name: source[name] for name in RUNTIME if name in source}
    spec = source.get("LUKAS_MODEL_CODE", "")
    if requested and ":" in requested:
        spec = requested
    elif requested and requested != "lukas-code" and not spec:
        spec = f"local:{requested}"
    if spec:
        env["LUKAS_MODEL_CODE"] = spec
    if effort:
        env["LUKAS_SWE_REASONING_EFFORT"] = effort
    if credential:
        if not spec.startswith("local:"):
            raise ValueError("The fixed credential requires a local-protocol model.")
        env.update(LUKAS_LOCAL_API_KEY=credential, LUKAS_LOCAL_BASE_URL=MODEL_GATEWAY,
                   CLAW_SINGLE_PASS="1")
        return env
    # The historical CLI can still use a directly configured provider. An
    # unrelated key must never be rebound to a custom or loopback endpoint.
    base = source.get("LUKAS_LOCAL_BASE_URL") or source.get("OPENROUTER_BASE_URL", "")
    if base:
        env["LUKAS_LOCAL_BASE_URL"] = base
    provider = spec.partition(":")[0]
    if provider == "local":
        key = source.get("LUKAS_LOCAL_API_KEY") if source.get("LUKAS_LOCAL_BASE_URL") else None
        if not key and base.rstrip("/") == MODEL_GATEWAY:
            key = source.get("OPENROUTER_API_KEY")
        if key:
            env["LUKAS_LOCAL_API_KEY"] = key
    else:
        for name in PROVIDER_KEYS.get(provider, ()):
            if source.get(name):
                env[name] = source[name]
                break
    return env


def filter_output(text, env):
    for name, value in env.items():
        if name.endswith("_API_KEY") and value:
            if len(value) >= 8:
                text = text.replace(value, "[redacted]")
            else:
                text = re.sub(r"(?<!\w)" + re.escape(value) + r"(?!\w)", "[redacted]", text)
    return text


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
        # The upstream workspace sets its own --network option unless its
        # whitelist was disabled at import time. Never append a conflicting one.
        from claw_swebench.config import NETWORK_WHITELIST
        whitelist = NETWORK_WHITELIST.strip().lower()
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

        env = coder_environment(os.environ, self.model, self.reasoning_effort,
                                getattr(self, "_host_credential", None))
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
        stdout = filter_output(stdout or "", env)
        stderr = filter_output(stderr or "", env)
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
