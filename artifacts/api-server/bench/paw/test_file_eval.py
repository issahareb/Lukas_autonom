# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Offline regression tests for artifact scoring. No model or database."""
import tempfile
import unittest
from pathlib import Path

from file_eval import compare


class ArtifactTest(unittest.TestCase):
    def test_exact_copy(self):
        with tempfile.TemporaryDirectory() as root:
            file = Path(root) / "copy.txt"
            self.assertEqual(compare(file, "abc", exact=True), "missing")
            file.write_bytes(b"abc\r\n")
            self.assertEqual(compare(file, "abc\n", exact=True), "content")
            self.assertEqual(compare(file, "abc\r\n", exact=True), "pass")

    def test_structured(self):
        with tempfile.TemporaryDirectory() as root:
            file = Path(root) / "test.json"
            file.write_bytes(b'{"x":0,"x":1}')
            self.assertEqual(compare(file, {"x": 1}), "format")
            file.write_bytes(b'{"x":true}')
            self.assertEqual(compare(file, {"x": 1}), "content")
            lines = file.with_suffix(".jsonl")
            lines.write_bytes(b'{"x":1}\r\n')
            self.assertEqual(compare(lines, [{"x": 1}]), "pass")
            lines.write_bytes(b'{"x":1}\n\n')
            self.assertEqual(compare(lines, [{"x": 1}]), "format")


if __name__ == "__main__":
    unittest.main()
