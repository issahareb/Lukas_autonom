# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Synthetic files only. No shell, container, model or external network."""

import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from lukas_review.workspace import perform


@unittest.skipUnless(os.name == "posix", "The Harbor guest must run Linux")
class FileProfile(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name) / "space"
        self.root.mkdir()
        (self.root / "data").mkdir()
        (self.root / "data" / "A.txt").write_text(
            "one\ntwö\n🚕" + "e" * 22000, encoding="utf-8"
        )
        (self.root / ".env").write_text("private marker")
        self.target = Path(folder.name) / "private.txt"
        self.target.write_text("private marker")

    def request(self, name, **args):
        return perform({"name": name, "args": args}, self.root)

    def test_paged_text_reads_and_complete_output(self):
        self.assertTrue(self.request("probe")["ok"])
        self.assertEqual(
            self.request("list_files", directory="")["files"], ["data/", "results/"]
        )
        first = self.request("read_text", path="data/A.txt")
        self.assertTrue(first["more"])
        last = self.request("read_text", path="data/A.txt", offset=len(first["text"]))
        self.assertFalse(last["more"])
        full = (self.root / "data" / "A.txt").read_text(encoding="utf-8")
        self.assertEqual(first["text"] + last["text"], full)
        output = self.request("save_result", filename="result.md", text="A 🚕")
        self.assertEqual(output["bytes"], len("A 🚕".encode()))
        self.assertEqual(
            self.request("read_text", path="results/result.md")["text"], "A 🚕"
        )
        self.assertFalse(
            self.request("save_result", filename="result.md", text="something else")[
                "ok"
            ]
        )
        self.assertEqual(
            (self.root / "results/result.md").read_text(encoding="utf-8"), "A 🚕"
        )

    def test_paths_and_links_never_escape_and_credentials_are_hidden(self):
        (self.root / "sym.txt").symlink_to(self.target)
        (self.root / "outside").symlink_to(self.target.parent, target_is_directory=True)
        os.link(self.target, self.root / "hard.txt")
        (self.root / "token.txt").write_text("private marker")
        for path in [
            "../private.txt",
            ".env",
            "token.txt",
            "data//A.txt",
            "sym.txt",
            "outside/private.txt",
            "hard.txt",
            "/etc/hosts",
            "data\\A.txt",
            "data/./A.txt",
            "a\x00b",
            "file\nname",
        ]:
            with self.subTest(path=path):
                res = self.request("read_text", path=path)
                self.assertFalse(res["ok"])
                self.assertNotIn("private marker", str(res))
        self.assertNotIn("token.txt", self.request("list_files", directory="")["files"])
        self.assertFalse(self.request("list_files", directory="outside")["ok"])
        (self.root / "results").symlink_to(self.target.parent, target_is_directory=True)
        self.assertFalse(self.request("probe")["ok"])
        self.assertFalse(
            self.request("save_result", filename="new.txt", text="x")["ok"]
        )
        self.assertFalse((self.target.parent / "new.txt").exists())

    def test_invalid_or_partial_output_is_never_committed(self):
        self.assertTrue(self.request("probe")["ok"])
        for name in [
            ".env",
            "../note.md",
            "test.py",
            "a/b.md",
            "/new.csv",
            "token.txt",
            "a\n.txt",
        ]:
            self.assertFalse(self.request("save_result", filename=name, text="x")["ok"])
        self.assertFalse(
            self.request("save_result", filename="x.md", text="y" * 40000)["ok"]
        )
        with patch("os.fsync", side_effect=OSError()):
            self.assertFalse(
                self.request("save_result", filename="note.md", text="x")["ok"]
            )
        self.assertEqual(list((self.root / "results").iterdir()), [])
        self.assertFalse(
            self.request("read_text", path="data/A.txt", offset=True)["ok"]
        )
        self.assertFalse(
            self.request("save_result", filename="x.md", text="x", path="x")["ok"]
        )
        self.assertFalse(self.request("run", command="unavailable")["ok"])

    def test_special_files_and_invalid_text_do_not_hang_or_leak_data(self):
        (self.root / "binary.txt").write_bytes(b"prefix\xff")
        (self.root / "null.txt").write_bytes(b"prefix\x00")
        (self.root / "large.txt").write_bytes(b"a" * 1100000)
        os.mkfifo(self.root / "pipe.txt")
        for path in ["pipe.txt", "binary.txt", "large.txt", "null.txt"]:
            self.assertFalse(self.request("read_text", path=path)["ok"])


if __name__ == "__main__":
    unittest.main()
