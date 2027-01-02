# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Verify the optional upstream interface with in-memory tickets and a loopback stub.

Run in an empty, keyless Python environment with the host's dependencies.
No dataset tasks are read by this test. Never invoke a simulator or judge.
"""

import os
import sys
import unittest
from pathlib import Path

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
import prepare
from lukas_review.client import ReviewHeld, decode
from test_review import call, local_fixture, reply

if len(sys.argv) != 2 or not sys.flags.isolated or not sys.flags.dont_write_bytecode:
    raise SystemExit("Use python -I -B bench/check_tau2.py PREPARED_DIRECTORY")
prepared = Path(sys.argv.pop()).absolute()
if prepare.verify(prepared).name != "tau2":
    raise SystemExit("Expected the pinned tau2 source.")
source = prepared / "source"
os.environ.update(
    TAU2_DATA_DIR=str(source / "data"),
    PYTHON_DOTENV_DISABLED="1",
    LITELLM_LOCAL_MODEL_COST_MAP="True",
    DO_NOT_TRACK="1",
    LITELLM_TELEMETRY="False",
    HF_HUB_OFFLINE="1",
)


from test_review import offline_host_check

sys.addaudithook(offline_host_check)
sys.path.insert(0, str(source / "src"))
from loguru import logger

logger.remove()
from lukas_review.tau2 import LukasAgent, register
from lukas_review.journal import Journal, Observation
import tempfile
from tau2.agent.llm_agent import LLMAgent
from tau2.data_model.message import (
    AssistantMessage,
    MultiToolMessage,
    ToolCall,
    ToolMessage,
    UserMessage,
)
from tau2.environment.tool import as_tool
from tau2.registry import Registry
from tau2.run import run_task


def check_status(ref: str) -> str:
    """Return a fake record.

    Args:
        ref: A synthetic ticket identifier.
    """
    raise AssertionError("A model worker must never execute tools itself")


def new_agent(port, **options):
    return LukasAgent(
        [as_tool(check_status)],
        "Refer only to the simulated ticket.",
        llm="local-alias",
        llm_args={"port": port, "max_calls": 4, **options},
    )


class HostInterface(unittest.TestCase):
    def test_upstream_registry_recognizes_agent_without_mutating_other_entries(self):
        self.assertTrue(callable(run_task))
        registry = Registry()
        register(registry)
        self.assertIs(registry.get_agent_constructor("lukas_review"), LukasAgent)
        self.assertTrue(issubclass(LukasAgent, LLMAgent))
        with self.assertRaises(ValueError):
            register(registry)

    def test_real_environment_schemas_and_policies_start_without_running_a_customer_or_task(
        self,
    ):
        from tau2.registry import registry

        for domain in ("airline", "retail", "telecom"):
            with (
                self.subTest(domain=domain),
                local_fixture([reply("Welcome.")]) as (port, requests),
            ):
                env = registry.get_env_constructor(domain)()
                policy = env.get_policy()
                catalog = env.get_tools()
                self.assertGreater(len(catalog), 2)
                agent = LukasAgent(
                    catalog,
                    policy,
                    llm="domain-stub",
                    llm_args={"port": port, "max_calls": 1},
                )
                try:
                    state = agent.get_init_state()
                    self.assertFalse(requests)
                    output, _ = agent.generate_next_message(
                        UserMessage(role="user", content="Hello."), state
                    )
                    self.assertEqual(output.content, "Welcome.")
                    self.assertEqual(len(requests), 1)
                    body = requests[0]["body"]
                    self.assertIn(policy, body["messages"][0]["content"])
                    self.assertEqual(body["tools"], [t.openai_schema for t in catalog])
                finally:
                    agent.close()

    def test_pinned_types_bind_tool_id_and_include_usage_for_repairs(self):
        with local_fixture(
            [
                call("unrelated", {}),
                call("check_status", {"ref": "T1"}),
                reply("Resolved."),
            ]
        ) as (port, requests):
            agent = new_agent(port, temperature=0)
            folder = tempfile.TemporaryDirectory()
            self.addCleanup(folder.cleanup)
            agent.bind_host(Journal(folder.name, "trial-1"),
                            lambda name, args: ("check_status", {"ref":"T1"}, "T1"))
            self.addCleanup(agent.close)
            agent.set_seed(17)
            state = agent.get_init_state(
                [AssistantMessage(role="assistant", content="Hello")]
            )
            self.assertFalse(requests)
            first, state = agent.generate_next_message(
                UserMessage(role="user", content="Check T1."), state
            )
            self.assertIsInstance(first, AssistantMessage)
            self.assertEqual(first.usage, {"prompt_tokens": 24, "completion_tokens": 8})
            self.assertIsNone(first.cost)
            self.assertEqual(
                first.tool_calls,
                [ToolCall(id="call_1", name="check_status", arguments={"ref": "T1"})],
            )
            result = ToolMessage(
                id=first.tool_calls[0].id,
                requestor="assistant",
                role="tool",
                content="T1 is closed.",
            )
            ticket = agent.dispatch_ticket
            agent.confirm(Observation(ticket.action_id, ticket.challenge, "check_status",
                                      {"ref":"T1"}, "T1", result.content, "test-receipt"))
            answer, state = agent.generate_next_message(
                MultiToolMessage(role="tool", tool_messages=[result]), state
            )
            self.assertEqual(answer.content, "Resolved.")
            self.assertEqual(
                answer.usage, {"prompt_tokens": 12, "completion_tokens": 4}
            )
            self.assertEqual(
                [msg.role for msg in state.messages],
                ["assistant", "user", "assistant", "tool", "assistant"],
            )
            self.assertEqual(agent.stats["calls"], 3)
            self.assertEqual(agent.stats["repairs"], 1)
            agent.close()
            self.assertEqual(len(requests), 3)
            for request in requests:
                body = request["body"]
                self.assertIn("simulated ticket", body["messages"][0]["content"])
                self.assertEqual(body["model"], "local-alias")
                self.assertEqual(body["temperature"], 0)
                self.assertEqual(body["seed"], 17)
                self.assertEqual(body["tools"][0]["function"]["name"], "check_status")
                self.assertNotIn("Authorization", request["headers"])
            self.assertEqual(
                requests[-1]["body"]["messages"][-1],
                {"role": "tool", "content": "T1 is closed.", "tool_call_id": "call_1"},
            )

    def test_recover_an_open_tool_without_submitting_it_again(self):
        prior = AssistantMessage(
            role="assistant",
            tool_calls=[ToolCall(id="x", name="check_status", arguments={"ref": "T2"})],
        )
        with local_fixture([reply("I could not confirm.")]) as (port, requests):
            agent = new_agent(port)
            self.addCleanup(agent.close)
            with self.assertRaises(ReviewHeld):
                agent.get_init_state([UserMessage(role="user", content="T2?"), prior])
            self.assertFalse(requests)

    def test_verified_denial_recovers_without_redispatch(self):
        with tempfile.TemporaryDirectory() as root, local_fixture([reply("I could not confirm.")]) as (port, requests):
            agent = new_agent(port)
            self.addCleanup(agent.close)
            book = Journal(root, "resume-denial")
            args = {"ref":"T2"}
            action = book.propose(0, "check_status", args)
            ticket = book.claim(action, "check_status", args, "T2")
            book.reconcile(lambda key: Observation(key, ticket.challenge, "check_status", args,
                "T2", '{"error":true,"content":"Permission denied"}', "denial-1"))
            agent.bind_host(book, lambda *_: self.fail("unexpected redispatch"))
            state = agent.get_init_state([
                UserMessage(role="user",content="T2?"),
                AssistantMessage(role="assistant",
                    tool_calls=[ToolCall(id="x",name="check_status",arguments=args)]),
                ToolMessage(id="x",requestor="assistant",role="tool",content="Permission denied",error=True),
            ])
            message, _ = agent.generate_next_message(UserMessage(role="user",content="Continue."), state)
            self.assertIn("could not", message.content)
            self.assertEqual(len(requests), 1)
            history = requests[0]["body"]["messages"]
            self.assertEqual(decode(history[-3]["tool_calls"][0]["function"]["arguments"]), args)
            self.assertIn("Permission denied", history[-2]["content"])
            self.assertIn("error", history[-2]["content"].lower())
            self.assertEqual(history[-2]["tool_call_id"], "x")

    def test_wrong_actor_replay_or_parallel_calls_are_held_before_model_use(self):
        for kind in (
            "wrong-actor",
            "unknown-result",
            "user-tool",
            "parallel",
            "reinit",
        ):
            with self.subTest(kind=kind), local_fixture([]) as (port, requests):
                agent = new_agent(port)
                self.addCleanup(agent.close)
                state = agent.get_init_state()
                one = ToolMessage(
                    role="tool", id="pending", content="ok", requestor="assistant"
                )
                with self.assertRaises(ReviewHeld):
                    if kind == "reinit":
                        agent.get_init_state()
                    elif kind == "wrong-actor":
                        agent.generate_next_message(
                            one.model_copy(update={"requestor": "user"}), state
                        )
                    elif kind == "unknown-result":
                        agent.generate_next_message(one, state)
                    elif kind == "user-tool":
                        agent.generate_next_message(
                            UserMessage(
                                role="user",
                                tool_calls=[
                                    ToolCall(id="a", name="check_status", arguments={})
                                ],
                            ),
                            state,
                        )
                    elif kind == "parallel":
                        agent.generate_next_message(
                            MultiToolMessage(role="tool", tool_messages=[one, one]),
                            state,
                        )
                self.assertFalse(requests)

    def test_no_hidden_model_url_key_or_automatic_provider_fallback(self):
        for invalid in [
            {"api_key": "test-key"},
            {"api_base": "https://example.test"},
            {"mode": "gateway"},
            {"allow_paid": True},
            {"timeout_seconds": 0},
            {"seed": True},
            {"temperature": 3},
        ]:
            with self.assertRaises(ReviewHeld):
                new_agent(1080, **invalid)


if __name__ == "__main__":
    unittest.main()
