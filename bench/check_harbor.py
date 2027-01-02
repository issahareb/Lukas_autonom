# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Offline Harbor interface test. No Docker daemon or model is contacted."""

import base64
import shlex
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, PropertyMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from lukas_review.client import ReviewHeld, decode, encode
from lukas_review.workspace import perform
from test_review import call, local_fixture, offline_host_check, reply

sys.addaudithook(offline_host_check)

from harbor.agents.factory import AgentFactory
from harbor.environments.base import ExecResult
from harbor.environments.docker.docker import DockerEnvironment
from harbor.models.agent.context import AgentContext
from harbor.models.task.config import EnvironmentConfig, NetworkMode, NetworkPolicy
from harbor.models.trial.config import AgentConfig
from lukas_review.harbor import LukasFilesAgent


class SimulatedTask(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.events = []
        self.environment = object.__new__(DockerEnvironment)
        self.environment._network_policy = NetworkPolicy(
            network_mode=NetworkMode.NO_NETWORK
        )
        self.environment._host_mounts = []
        self.environment.auto_mounting = False
        self.environment.task_env_config = EnvironmentConfig()
        self.environment._merge_env = lambda _: None
        self.environment.exec = AsyncMock(side_effect=self.guest)
        self.compose = patch.object(
            DockerEnvironment,
            "_uses_compose",
            new_callable=PropertyMock,
            return_value=False,
        ).start()
        self.addCleanup(patch.stopall)

    async def guest(self, command, cwd, timeout_sec, user, **kwargs):
        self.assertEqual(kwargs, {})
        self.assertEqual(cwd, "/tmp_workspace")
        self.assertNotEqual(user, "root")
        self.assertEqual(user, 1000)
        self.assertLessEqual(timeout_sec, 15)
        words = shlex.split(command)
        self.assertEqual(words[:5], ["/usr/bin/python3", "-I", "-S", "-B", "-c"])
        self.assertEqual(len(words), 7)
        self.assertEqual(
            words[5],
            (Path(__file__).parent / "lukas_review" / "workspace.py").read_text(
                encoding="utf-8"
            ),
        )
        action = decode(base64.b64decode(words[6], validate=True))
        self.events.append(action["name"])
        # Direct function call on synthetic files, never run a generated command.
        return ExecResult(
            return_code=0, stdout=encode(perform(action, self.root)).decode()
        )

    def build(self, port, **flags):
        options = {"max_calls": 5, "port": port, "isolated_workspace": True,
                   "journal_dir": str(self.root), "task_id": "harbor-check", **flags}
        config = AgentConfig(
            import_path="lukas_review.harbor:LukasFilesAgent",
            model_name="review-alias",
            kwargs=options,
        )
        agent = AgentFactory.create_agent_from_config(config, logs_dir=self.root)
        self.assertIsInstance(agent, LukasFilesAgent)
        return agent

    async def test_real_factory_with_bounded_synthetic_workspace(self):
        (self.root / "data.txt").write_text("The desk is closed.", encoding="utf-8")
        text = "Desk closed. Preserve 'quotes' and $variables as text."
        with local_fixture(
            [
                call("list_files", {"directory": ""}),
                call("read_text", {"path": "data.txt"}),
                call("save_result", {"filename": "out.md", "text": text}),
                reply("Saved."),
            ]
        ) as (port, requests):
            agent = self.build(port)
            context = AgentContext()
            await agent.setup(self.environment)
            self.assertFalse(requests)
            await agent.run(
                "Read data.txt and write a summary.", self.environment, context
            )
            self.assertEqual(
                (self.root / "results" / "out.md").read_text(encoding="utf-8"), text
            )
            self.assertEqual(
                self.events, ["probe", "list_files", "read_text", "save_result"]
            )
            self.assertEqual(context.n_input_tokens, 48)
            self.assertEqual(context.n_output_tokens, 16)
            self.assertIsNone(context.cost_usd)
            self.assertEqual(context.metadata["lukas_review"]["calls"], 4)
            self.assertEqual(context.metadata["lukas_answer"], "Saved.")
            self.assertIn(
                "The desk is closed.", requests[2]["body"]["messages"][-1]["content"]
            )
            with self.assertRaises(ReviewHeld):
                await agent.run("Again", self.environment, context)
            self.assertEqual(len(requests), 4)

    async def test_lost_reply_is_checked_on_restart_without_a_second_write(self):
        with local_fixture([call("save_result", {"filename":"done.txt","text":"done"})]) as (port, requests):
            agent = self.build(port)
            await agent.setup(self.environment)

            async def lost(*args, **kwargs):
                await self.guest(*args, **kwargs)
                raise TimeoutError()

            self.environment.exec = AsyncMock(side_effect=lost)
            with self.assertRaisesRegex(ReviewHeld, "outcome_unknown"):
                await agent.run("Store result", self.environment, AgentContext())
            self.environment.exec = AsyncMock(side_effect=self.guest)
            with self.assertRaisesRegex(ReviewHeld, "matching_file_needs_receipt"):
                await self.build(port).setup(self.environment)
            self.assertEqual(self.events, ["probe", "save_result", "inspect_save"])
            self.assertEqual(len(requests), 1)

    async def test_policy_is_checked_again_after_setup_and_before_each_operation(self):
        def change(_):
            self.environment._network_policy = NetworkPolicy(
                network_mode=NetworkMode.PUBLIC
            )
            return call("save_result", {"filename": "x.txt", "text": "stop"})

        with local_fixture([change]) as (port, requests):
            agent = self.build(port)
            await agent.setup(self.environment)
            with self.assertRaises(ReviewHeld):
                await agent.run("Store x", self.environment, AgentContext())
            self.assertEqual(self.events, ["probe"])
            self.assertEqual(len(requests), 1)

    async def test_no_unscoped_execution_or_ambient_configuration(self):
        with local_fixture([]) as (port, requests):
            for option in (
                {"isolated_workspace": False},
                {"mode": "gateway"},
                {"max_calls": 0},
                {"api_key": "test-key"},
            ):
                with self.assertRaises(ReviewHeld):
                    self.build(port, **option)
            agent = self.build(port)
            for unsafe in (object(), None):
                with self.assertRaises(ReviewHeld):
                    await agent.setup(unsafe)
            self.compose.return_value = True
            with self.assertRaises(ReviewHeld):
                await agent.setup(self.environment)
            self.compose.return_value = False
            for key, unsafe in [
                ("auto_mounting", True),
                ("_host_mounts", [{}]),
                ("_merge_env", lambda _: {"KEY": "test-only"}),
                ("_network_policy", NetworkPolicy(network_mode=NetworkMode.PUBLIC)),
            ]:
                with (
                    self.subTest(key=key),
                    patch.object(self.environment, key, unsafe),
                    self.assertRaises(ReviewHeld),
                ):
                    await agent.setup(self.environment)
            self.assertFalse(requests)
            self.assertFalse(self.events)

    async def test_interrupted_write_is_held_without_any_automatic_resend(self):
        with local_fixture(
            [call("save_result", {"filename": "x.txt", "text": "save"})]
        ) as (port, requests):
            agent = self.build(port)
            await agent.setup(self.environment)
            self.environment.exec = AsyncMock(side_effect=TimeoutError())
            context = AgentContext()
            with self.assertRaisesRegex(ReviewHeld, "outcome_unknown"):
                await agent.run("Store x", self.environment, context)
            self.assertEqual(self.environment.exec.await_count, 1)
            self.assertEqual(len(requests), 1)
            self.assertEqual(context.metadata["lukas_review"]["calls"], 1)
            self.assertNotIn("lukas_answer", context.metadata)


if __name__ == "__main__":
    unittest.main()
