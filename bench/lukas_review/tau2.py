# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""τ²-Bench v0.1.3 host interface for a fresh, keyless review process.

This is a non-oracle LLMAgent. The host supplies its normal domain policy and
tool schemas and remains the only component that can execute benchmark tools.
Register explicitly. Importing the module never starts an evaluation.
"""

import os
from dataclasses import replace

from .client import Profile, ReviewHeld, Session, decode, encode, require
from .journal import Journal, digest

# The upstream package loads .env files at import. Set these in the launcher
# before importing any τ² module. Never run the host next to real credentials.
require(os.getenv("PYTHON_DOTENV_DISABLED") == "1", "disable_host_dotenv")
require(
    os.getenv("LITELLM_LOCAL_MODEL_COST_MAP") == "True", "disable_host_price_downloads"
)

from tau2.agent.base import is_valid_agent_history_message
from tau2.agent.llm_agent import LLMAgent
from tau2.data_model.message import (
    AssistantMessage,
    MultiToolMessage,
    ToolCall,
    ToolMessage,
    UserMessage,
)


def _frame(message):
    require(is_valid_agent_history_message(message), "unexpected_host_role")
    if isinstance(message, UserMessage):
        return {"role": "user", "content": message.content}
    if isinstance(message, ToolMessage):
        result = message.content if message.content is not None else "null"
        if message.error:
            result = encode({"error": True, "content": result}).decode().rstrip()
        return {"role": "tool", "content": result, "tool_call_id": message.id}
    require(isinstance(message, AssistantMessage))
    frame = {"role": "assistant", "content": message.content}
    if message.tool_calls:
        require(len(message.tool_calls) == 1, "one_tool_at_a_time")
        call = message.tool_calls[0]
        require(call.requestor == "assistant", "unexpected_host_role")
        frame["tool_calls"] = [
            {
                "type": "function",
                "id": call.id,
                "function": {
                    "name": call.name,
                    "arguments": encode(call.arguments).decode().rstrip(),
                },
            }
        ]
    return frame


def _assistant(frame, before, after):
    require(frame.get("role") == "assistant")
    calls = None
    if "tool_calls" in frame:
        require(len(frame["tool_calls"]) == 1, "one_tool_at_a_time")
        call = frame["tool_calls"][0]
        fn = call["function"]
        calls = [
            ToolCall(
                id=call["id"],
                name=fn["name"],
                arguments=decode(fn["arguments"]),
                requestor="assistant",
            )
        ]
    usage = None
    if not after["unmeasured"]:
        usage = {
            key: after[key] - (before or {}).get(key, 0)
            for key in ("prompt_tokens", "completion_tokens")
        }
    return AssistantMessage(
        role="assistant",
        content=frame["content"],
        tool_calls=calls,
        usage=usage,
        cost=None,
    )


class LukasAgent(LLMAgent):
    """One bounded, serial worker per task. Never receive an oracle or task solution."""

    def __init__(self, tools, domain_policy, llm=None, llm_args=None):
        require(
            type(llm_args) is dict and "max_calls" in llm_args, "explicit_call_limit"
        )
        try:
            self._profile = Profile(model=llm, **llm_args)
        except TypeError:
            raise ReviewHeld("unsupported_host_options") from None
        super().__init__(
            tools=tools, domain_policy=domain_policy, llm=llm, llm_args=llm_args
        )
        self._session = None
        self._state = None
        self._closed = False
        self._journal = self._authorize = self._ticket = self._receipt = None

    def bind_host(self, journal, authorize):
        """Install the trusted runner sidecar before get_init_state, never via model options."""
        require(self._session is None and not self._closed and type(journal) is Journal
                and self._journal is None and callable(authorize), "invalid_host_binding")
        self._journal, self._authorize = journal, authorize

    @property
    def dispatch_ticket(self):
        return self._ticket

    def confirm(self, observation):
        """The executor supplies observed evidence before delivering its ToolMessage."""
        require(self._ticket is not None and not self._closed
                and observation.action_id == self._ticket.action_id, "unexpected_receipt")
        self._receipt = self._journal.confirm(observation)

    def set_seed(self, seed):
        require(self._session is None and not self._closed, "task_already_started")
        self._profile = replace(self._profile, seed=seed)

    def get_init_state(self, message_history=None):
        require(self._session is None and not self._closed, "one_worker_per_task")
        history = list(message_history or [])
        frames = [_frame(item) for item in history]
        self._state = super().get_init_state(history)
        self._session = Session(
            self._profile,
            self.system_prompt,
            [t.openai_schema for t in self.tools],
            frames,
            journal=self._journal,
        )
        return self._state

    @property
    def stats(self):
        return self._session.stats if self._session else None

    def generate_next_message(self, message, state):
        require(
            self._session and not self._closed and state is self._state,
            "invalid_task_state",
        )
        try:
            if isinstance(message, MultiToolMessage):
                require(len(message.tool_messages) == 1, "one_tool_at_a_time")
                message = message.tool_messages[0]
            require(
                isinstance(message, (UserMessage, ToolMessage)), "unexpected_host_role"
            )
            before = self.stats
            frame = _frame(message)
            if isinstance(message, ToolMessage):
                require(self._receipt is not None, "receipt_required")
                frame["receipt"] = self._receipt
            result = self._session.step(frame)
            self._ticket = self._receipt = None
            answer = _assistant(result, before, self.stats)
            if answer.tool_calls:
                call = answer.tool_calls[0]
                require(self._authorize is not None, "host_approval_required")
                approved = self._authorize(call.name, decode(encode(call.arguments)))
                require(type(approved) is tuple and len(approved) == 3, "host_approval_required")
                tool, arguments, destination = approved
                require(tool == call.name and digest(arguments) == digest(call.arguments),
                        "approval_changed")
                self._ticket = self._journal.claim(
                    self._session.action_id, tool, arguments, destination
                )
            state.messages.extend([message, answer])
            return answer, state
        except BaseException:
            self.close()
            raise

    def close(self):
        self._closed = True
        if self._session:
            self._session.close()


def register(registry):
    """Register exactly once in the caller's registry without overwriting existing agents."""
    registry.register_agent(LukasAgent, "lukas_review")
