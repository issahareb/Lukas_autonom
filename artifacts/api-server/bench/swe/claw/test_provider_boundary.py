# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Run the credential boundary in CI without downloading any upstream code."""
import importlib.util
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import patch


def load_adapter():
    spec = importlib.util.spec_from_file_location("under_test", Path(__file__).with_name("lukas.py"))
    adapter = importlib.util.module_from_spec(spec)
    fake = {
        "claw_swebench.claws.base": types.SimpleNamespace(BaseClawAdapter=object, decode_output=None),
        "claw_swebench.types": types.SimpleNamespace(AgentResult=object),
    }
    with patch.dict(sys.modules, fake):
        spec.loader.exec_module(adapter)
    return adapter


class CredentialBoundary(unittest.TestCase):
    def setUp(self):
        self.module = load_adapter()
        self.source = {
            "PATH": "/usr/bin",
            "NODE_OPTIONS": "private",
            "OPENROUTER_API_KEY": "router-only",
            "DATABASE_URL": "private",
            "AWS_SESSION_TOKEN": "private",
            "OPENAI_API_KEY": "unselected",
            "HTTPS_PROXY": "private",
        }

    def test_loopback_starts_keyless_even_with_other_providers_present(self):
        for base in ["http://127.0.0.1:8080/v1", "http://localhost:11434/v1", "http://[::1]:4000/v1"]:
            env = self.module.coder_environment(self.source | {"LUKAS_LOCAL_BASE_URL":base}, "local:review", None)
            self.assertEqual(env, {"PATH":"/usr/bin", "LUKAS_MODEL_CODE":"local:review", "LUKAS_LOCAL_BASE_URL":base})

    def test_one_explicit_key_for_one_host(self):
        api = self.module.MODEL_GATEWAY
        for address in [None, api, api+"/", "https://example.test", "https://example.test/openrouter.ai"]:
            source = self.source.copy()
            if address:
                source["OPENROUTER_BASE_URL"] = address
            env = self.module.coder_environment(source, "local:review", None)
            keys = [v for k,v in env.items() if k.endswith("_API_KEY")]
            self.assertEqual(keys, ["router-only"] if address in (api, api+"/") else [])
        self.source["LUKAS_LOCAL_API_KEY"] = "unused-local"
        env = self.module.coder_environment(self.source | {"LUKAS_SWE_REASONING_EFFORT":"xhigh"}, "local:review", "host-test")
        self.assertEqual(env,{"PATH":"/usr/bin","LUKAS_MODEL_CODE":"local:review",
                              "LUKAS_LOCAL_BASE_URL":api,"LUKAS_LOCAL_API_KEY":"host-test",
                              "LUKAS_SWE_REASONING_EFFORT":"xhigh","CLAW_SINGLE_PASS":"1"})
        with self.assertRaises(ValueError):
            self.module.coder_environment(self.source,"openai:test","host-test")
        self.assertNotIn("host-test", self.module.filter_output("bad request host-test",env))

    def test_an_explicit_provider_does_not_inherit_the_other_keys(self):
        self.source.update(LUKAS_LOCAL_BASE_URL="http://127.0.0.1:8080/v1",
                           LUKAS_LOCAL_API_KEY="dedicated-key")
        env = self.module.coder_environment(self.source, "openai:review", None)
        self.assertEqual([k for k in env if k.endswith("_API_KEY")],["OPENAI_API_KEY"])
        local = self.module.coder_environment(self.source, "local:review", None)
        self.assertEqual(local["LUKAS_LOCAL_API_KEY"],"dedicated-key")
        self.assertEqual([k for k in local if k.endswith("_API_KEY")],["LUKAS_LOCAL_API_KEY"])


if __name__ == "__main__":
    unittest.main()
