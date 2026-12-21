# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Limited text workspace agent for Harbor 0.30.0. No shell or internet tool.

This profile is designed for independent, isolated checks. It is not the
full-network WildClawBench configuration and must never be scored as that run.
"""

import asyncio
import base64
import shlex
from pathlib import Path

from harbor.agents.base import BaseAgent
from harbor.environments.docker.docker import DockerEnvironment
from harbor.models.task.config import NetworkMode

from .client import Profile, ReviewHeld, Session, decode, encode, require

GUEST = Path(__file__).with_name("workspace.py").read_text(encoding="utf-8")
POLICY = """Use the assigned text workspace only. Paths are relative to /tmp_workspace.
Supported UTF-8 files are txt, md, csv, tsv, json and ics. Use save_result to create
new files in results. Verify the returned outcome. There is no shell, browser or
outside communication. Report limitations and unfinished steps accurately."""


def tool(name, description, required, **properties):
    return {
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "parameters": {
                "type": "object",
                "properties": {k: {"type": v} for k, v in properties.items()},
                "required": required,
                "additionalProperties": False,
            },
        },
    }


TOOLS = [
    tool(
        "list_files",
        "List the first 200 visible text files and folders. Use an empty string at the root.",
        ["directory"],
        directory="string",
    ),
    tool(
        "read_text",
        "Read up to 16000 characters at an optional character offset. A file can be up to 1 MB.",
        ["path"],
        path="string",
        offset="integer",
    ),
    tool(
        "save_result",
        "Create one new UTF-8 file under results. Use a simple filename, up to 32000 bytes of text.",
        ["filename", "text"],
        filename="string",
        text="string",
    ),
]


def _check(environment):
    # The framework version is pinned. Fail closed if policy evidence changes
    # or is unavailable. The operator must independently verify daemon isolation.
    require(type(environment) is DockerEnvironment, "docker_only")
    try:
        private = (
            environment.network_policy.network_mode == NetworkMode.NO_NETWORK
            and environment.auto_mounting is False
            and environment._host_mounts == []
            and not environment._uses_compose
            and not environment.task_env_config.env
            and not environment._merge_env(None)
        )
    except (AttributeError, TypeError):
        private = False
    require(private, "isolation_required")


async def _exchange(environment, name, arguments):
    _check(environment)
    wire = encode({"name": name, "args": arguments})
    if len(wire) > 64000:
        return {"ok": False, "error": "input_limit"}
    # Only a fixed program and a base64-encoded JSON value reach the guest.
    # No model-provided text is evaluated as a command, expression or filename on the host.
    command = (
        "/usr/bin/python3 -I -S -B -c "
        + shlex.quote(GUEST)
        + " "
        + base64.b64encode(wire).decode("ascii")
    )
    try:
        result = await asyncio.wait_for(
            environment.exec(
                command=command, cwd="/tmp_workspace", timeout_sec=12, user=1000
            ),
            timeout=15,
        )
        require(
            result.return_code == 0
            and not result.stderr
            and isinstance(result.stdout, str)
            and len(result.stdout) <= 240000,
            "outcome_unknown",
        )
        message = decode(result.stdout)
        require(
            type(message) is dict
            and type(message.get("ok")) is bool
            and message.get("error") != "outcome_unknown",
            "outcome_unknown",
        )
        return message
    # Third-party backends have unrelated exception types. Never expose a raw
    # diagnostic or retry a write when the provider may have completed it.
    except Exception:  # noqa: BLE001
        raise ReviewHeld("outcome_unknown") from None


class LukasFilesAgent(BaseAgent):
    """Single-use, off-network text workspace profile. No automatic task loading."""

    @staticmethod
    def name():
        return "lukas-files-review"

    def version(self):
        return "1"

    def __init__(
        self,
        logs_dir,
        model_name=None,
        logger=None,
        *,
        isolated_workspace=False,
        extra_env=None,
        override_setup_timeout_sec=None,
        skip_model_parsing=False,
        **options,
    ):
        require(isolated_workspace is True and not extra_env, "acknowledge_isolation")
        require("max_calls" in options, "explicit_call_limit")
        try:
            self._profile = Profile(model=model_name, **options)
        except TypeError:
            raise ReviewHeld("unsupported_host_options") from None
        super().__init__(
            logs_dir=logs_dir,
            model_name=model_name,
            logger=logger,
            skip_model_parsing=skip_model_parsing,
            override_setup_timeout_sec=override_setup_timeout_sec,
        )
        self._environment = None
        self._started = False

    async def setup(self, environment):
        require(self._environment is None and not self._started, "one_worker_per_task")
        probe = await _exchange(environment, "probe", {})
        require(probe == {"ok": True}, "workspace_unavailable")
        self._environment = environment

    async def run(self, instruction, environment, context):
        require(
            not self._started
            and self._environment is not None
            and self._environment is environment,
            "one_worker_per_task",
        )
        self._started = True
        _check(environment)
        session = Session(self._profile, POLICY, TOOLS)
        try:
            turn = {"role": "user", "content": instruction}
            while True:
                _check(environment)
                response = await asyncio.to_thread(session.step, turn)
                if "tool_calls" not in response:
                    context.metadata = {
                        **(context.metadata or {}),
                        "lukas_answer": response["content"],
                    }
                    break
                call = response["tool_calls"][0]
                action = call["function"]
                result = await _exchange(
                    environment, action["name"], decode(action["arguments"])
                )
                turn = {
                    "role": "tool",
                    "tool_call_id": call["id"],
                    "content": encode(result).decode().rstrip(),
                }
        finally:
            session.close()
            stats = session.stats
            if stats is not None:
                context.n_input_tokens = stats["prompt_tokens"]
                context.n_output_tokens = stats["completion_tokens"]
                context.metadata = {**(context.metadata or {}), "lukas_review": stats}
