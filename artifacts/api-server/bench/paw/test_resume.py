# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Synthetic checkpoint tests. No network, model server or model output."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from file_eval import run


class ResumeTest(unittest.TestCase):
    def test_scoring_and_resume(self):
        cases = {k: (k,) for k in ("ok", "wrong", "interrupted")}
        with tempfile.TemporaryDirectory() as tmp, patch("file_eval.CASES", cases), \
             patch("file_eval.run_identity", return_value={"tree": "a"}), \
             patch("file_eval.evaluate", side_effect=[dict(outcome="pass"), dict(outcome="content"),
                   OSError(), dict(outcome="pass")]) as evaluate:
            out = Path(tmp)
            self.assertEqual(run(out), 2)
            self.assertEqual(run(out), 1)
            self.assertEqual(run(out), 1)
            self.assertEqual(evaluate.call_count, 4)
            self.assertEqual(evaluate.call_args.args[0], ("interrupted",))
            report = out / "files.json"
            state = json.loads(report.read_bytes())
            self.assertEqual(state["interruptions"], {"interrupted": {"OSError": 1}})
            with patch("file_eval.CASES", {"other": ()}), self.assertRaises(RuntimeError):
                run(out)
            with patch("file_eval.run_identity", return_value={"tree": "b"}), self.assertRaises(RuntimeError):
                run(out)
            state["cases"]["wrong"]["outcome"] = "unknown"
            report.write_text(json.dumps(state))
            with self.assertRaises(ValueError):
                run(out)


if __name__ == "__main__":
    unittest.main()
