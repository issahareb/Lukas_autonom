# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Synthetic fixtures only. Do not fetch any repositories or run an agent."""

import contextlib
import dataclasses
import hashlib
import io
import json
import os
import struct
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import prepare as app


class Preparation(unittest.TestCase):
    def setUp(self):
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        self.root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        self.out = self.root / "example folder"
        self.http = stack.enter_context(
            patch.object(app, "download", side_effect=AssertionError("network"))
        )
        self.sentinel = self.root / "unauthorized"
        self.files = {
            "LICENSE": b"synthetic",
            "README.md": b"fixture",
            "run_infer.py": (
                "open(" + repr(str(self.sentinel)) + ", 'w').close()"
            ).encode(),
        }
        self.item = dataclasses.replace(
            app.PROFILES["swe"],
            count=3,
            size=sum(map(len, self.files.values())),
            digest=app.tree_hash(self.files),
        )
        self.link = "https://github.com/" + self.item.repo
        self.archive = self.root / "archive.zip"
        self.make_zip()

    def make_zip(self, extras=None, *, revision=None, update=None):
        with zipfile.ZipFile(self.archive, "w", compression=zipfile.ZIP_DEFLATED) as z:
            prefix = self.item.prefix
            z.comment = (revision or self.item.commit).encode()
            z.mkdir(prefix)
            for name, body in (self.files | (update or {})).items():
                z.writestr(prefix + name, body)
            for path, body in (extras or {}).items():
                if isinstance(path, str):
                    path = prefix + path
                z.writestr(path, body)

    def test_paste_known_links(self):
        for suffix in [
            "",
            "/",
            ".git",
            "/tree/main",
            "/tree/" + self.item.commit,
            "/blob/main/README.md",
            "#readme",
        ]:
            self.assertEqual(app.resolve(self.link + suffix), app.PROFILES["swe"])
        for url, family in [
            ("https://claw-swe-bench.github.io/", "swe"),
            ("https://github.com/sierra-research/tau2-bench", "tau2"),
            ("https://github.com/InternLM/WildClawBench", "wild"),
            ("https://huggingface.co/datasets/internlm/WildClawBench-Harbor", "wild"),
        ]:
            self.assertEqual(app.resolve(url).name, family)
        self.http.assert_not_called()

    def test_unsupported_links_never_download_or_print_input(self):
        for link in [
            self.link + "?secret=not-for-logs",
            self.link + "/tree/bad",
            self.link + "/tree/" + "f" * 40,
            self.link + "/../test",
            self.link + "/issues/2",
            "https://github.com/new/project",
            "file:///tmp/archive.zip",
            "http://127.0.0.1",
            self.link.replace("github.com", "github.com.evil.example"),
            self.link.replace("github.com", "reader:secret@github.com"),
            self.link.replace("https:", "http:"),
            self.link + "%00",
            self.link + "\n",
            self.link.replace("github.com", "github.com:443"),
            "not-for-logs",
        ]:
            with (
                self.subTest(link=link),
                contextlib.redirect_stderr(io.StringIO()) as err,
            ):
                with contextlib.redirect_stdout(io.StringIO()) as out:
                    self.assertNotEqual(app.main([link, "--out", str(self.out)]), 0)
                self.assertNotIn("not-for-logs", err.getvalue() + out.getvalue())
        self.http.assert_not_called()
        self.assertFalse(self.out.exists())

    def test_plan_and_recheck_are_offline_and_do_not_execute_source(self):
        with (
            patch.dict(app.PROFILES, {"swe": self.item}),
            contextlib.redirect_stdout(io.StringIO()) as log,
        ):
            args = [self.link, "--out", str(self.out)]
            self.assertEqual(app.main(args + ["--plan"]), 0)
            self.assertFalse(self.out.exists())
            self.assertEqual(app.main(args + ["--archive", str(self.archive)]), 0)
            self.assertEqual(app.main(args), 0)
            self.assertEqual(app.main(["--verify", str(self.out)]), 0)
            report = json.loads((self.out / "receipt.json").read_bytes())
            self.assertEqual(report, app.receipt(self.item))
            self.assertFalse(report["ready_to_score"])
            self.assertNotIn(str(self.root), json.dumps(report))
            self.assertIn(self.item.commit, log.getvalue())
        self.assertFalse(self.sentinel.exists())
        self.http.assert_not_called()

    def test_changed_files_and_existing_paths_are_held_without_overwriting(self):
        self.out.mkdir()
        target = self.out / "source"
        target.mkdir()
        marker = target / "README.md"
        marker.write_bytes(b"keep")
        with self.assertRaises(app.Hold):
            app.prepare(self.item, self.out, self.archive)
        self.assertEqual(marker.read_bytes(), b"keep")
        ready = self.root / "ready"
        with patch.dict(app.PROFILES, {"swe": self.item}):
            app.prepare(self.item, ready, self.archive)
        (ready / "source" / "README.md").write_bytes(b"other")
        with patch.dict(app.PROFILES, {"swe": self.item}), self.assertRaises(app.Hold):
            app.verify(ready)
        self.assertFalse(self.sentinel.exists())

    def test_archive_path_and_digest_failures_leave_no_ready_folder(self):
        for name in [
            "../escape",
            "/abs",
            "source\\file",
            "stream:ads",
            "NUL.txt",
            "test/./a",
            "trailing. ",
            "readme.md",
            "sub/COM2",
            "README.md/sub",
        ]:
            self.make_zip({name: b"not allowed"})
            with self.subTest(name=name), self.assertRaises(app.Hold):
                app.prepare(self.item, self.out, self.archive)
            self.assertFalse(self.out.exists())
        for options in [
            {"revision": "3" * 40},
            {"update": {"README.md": b"Fixture"}},
        ]:
            self.make_zip(**options)
            with self.assertRaises(app.Hold):
                app.prepare(self.item, self.out, self.archive)
        self.assertFalse(self.out.exists())
        self.assertFalse(self.sentinel.exists())

    def test_bad_archive_metadata_and_compression_stop_before_any_write(self):
        for mutation in [
            "broken",
            "link",
            "comment",
            "method",
            "encrypted",
            "empty",
            "fakecount",
        ]:
            self.make_zip()
            if mutation == "link":
                entry = zipfile.ZipInfo(self.item.prefix + "reference")
                entry.create_system = 3
                entry.external_attr = 0o120777 << 16
                self.make_zip({entry: b"elsewhere"})
            data = bytearray(self.archive.read_bytes())
            header = data.index(b"PK\x01\x02")
            if mutation == "broken":
                data[0:2] = b"NO"
            if mutation == "comment":
                data[-1] = 0
            if mutation == "method":
                struct.pack_into("<H", data, header + 10, 99)
            if mutation == "encrypted":
                struct.pack_into("<H", data, header + 8, 1)
            if mutation == "empty":
                data.clear()
            if mutation == "fakecount":
                struct.pack_into("<H", data, len(data) - 52, 65535)
            self.archive.write_bytes(data)
            with (
                self.subTest(mutation=mutation),
                contextlib.redirect_stderr(io.StringIO()),
                contextlib.redirect_stdout(io.StringIO()),
            ):
                with patch.dict(app.PROFILES, {"swe": self.item}):
                    self.assertEqual(
                        app.main(
                            [
                                self.link,
                                "--out",
                                str(self.out),
                                "--archive",
                                str(self.archive),
                            ]
                        ),
                        2,
                    )
                self.assertFalse(self.out.exists())

    def test_receipt_is_not_a_source_of_trust_and_added_files_are_detected(self):
        with patch.dict(app.PROFILES, {"swe": self.item}):
            app.prepare(self.item, self.out, self.archive)
            published = self.out / "receipt.json"
            record = published.read_bytes()
            published.write_text('{"ready_to_score":true}', encoding="ascii")
            with self.assertRaises(app.Hold):
                app.verify(self.out)
            published.write_bytes(record)
            (self.out / "source" / "extra").write_bytes(b"added")
            with self.assertRaises(app.Hold):
                app.verify(self.out)

    def test_links_on_disk_are_never_followed(self):
        target = self.root / "backup"
        target.write_bytes(self.files["README.md"])
        with patch.dict(app.PROFILES, {"swe": self.item}):
            app.prepare(self.item, self.out, self.archive)
            verified = self.out / "source" / "README.md"
            verified.unlink()
            try:
                verified.symlink_to(target)
            except OSError:
                self.skipTest("local filesystem does not support symlinks")
            with self.assertRaises(app.Hold):
                app.verify(self.out)
            self.assertEqual(target.read_bytes(), self.files["README.md"])

    def test_catalogue_cannot_select_credentials_workflows_or_results(self):
        for profile in app.PROFILES.values():
            self.assertRegex(profile.commit, r"^[a-f0-9]{40}$")
            self.assertRegex(profile.digest, r"^[a-f0-9]{64}$")
            for name in (
                ".git/config",
                ".github/workflows/test.yml",
                "my_api.json",
                ".env",
                ".env.example",
                "data/tau2/results/prior.json",
                "WildClawBench_report.pdf",
            ):
                self.assertFalse(profile.selected(name))
        self.assertIn("15,412,146,324", app.PROFILES["wild"].later)

    def test_only_the_fixed_archive_is_requested_without_auth(self):
        self.http.side_effect = None
        self.http.return_value = self.archive.read_bytes()
        with (
            patch.dict(app.PROFILES, {"swe": self.item}),
            contextlib.redirect_stdout(io.StringIO()) as out,
            patch.dict(
                os.environ,
                {
                    "OPENAI_API_KEY": "test-fake-key",
                    "OPENROUTER_API_KEY": "test-fake-key",
                    "GITHUB_TOKEN": "test-fake-key",
                },
            ),
        ):
            self.assertEqual(app.main([self.link, "--out", str(self.out)]), 0)
            self.http.assert_called_once_with(
                "codeload.github.com",
                f"/{self.item.repo}/zip/{self.item.commit}",
                self.item.max_archive,
            )
            self.assertNotIn("test-fake-key", out.getvalue())
            self.assertNotIn(b"test-fake-key", (self.out / "receipt.json").read_bytes())

    def test_inspection_is_opt_in_metadata_only_and_does_not_disclose_path_names(self):
        self.http.side_effect = None
        self.http.return_value = json.dumps(
            {
                "truncated": False,
                "tree": [
                    {"type": "blob", "path": "private-name/" + name, "mode": "100644"}
                    for name in (
                        "instruction.md",
                        "task.toml",
                        "environment/Dockerfile",
                        "tests/test.sh",
                    )
                ],
            }
        ).encode()
        with contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(
                app.main(["--inspect", "https://github.com/sample/public"]), 0
            )
        self.assertIn("directories: 1", out.getvalue())
        self.assertNotIn("private-name", out.getvalue())
        self.http.assert_called_once_with(
            "api.github.com",
            "/repos/sample/public/git/trees/HEAD?recursive=1",
            2_000_000,
        )
        for link in (
            "https://github.com/a/b?access_token=x",
            "https://github.com/root/../secret",
            "https://github.com/u/r.git/extra",
            "http://example.org",
        ):
            with self.assertRaises(app.Hold):
                app.inspect(link)
        self.assertEqual(self.http.call_count, 1)
        self.http.return_value = b'{"truncated":true,"tree":[]}'
        with self.assertRaises(app.Hold):
            app.inspect("https://github.com/sample/public")
        self.assertFalse(self.out.exists())


class QuestionLinks(unittest.TestCase):
    def setUp(self):
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        self.root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        self.folder = self.root / "private export"
        self.http = stack.enter_context(patch.object(app, "download"))
        self.link = "https://github.com/test-org/demo/blob/main/data/example.jsonl"
        self.commit = "d3" * 20
        self.meta = (
            b'{"full_name":"Test-Org/demo","private":false,"visibility":"public"}'
        )
        self.lines = (
            '{"id":"T2","question":"Wie spät?","answer":"NOT_FOR_THE_MODEL"}\n'
            '{"question":"Second\\nline","rubric":"NEVER_RETAIN"}\n'
        ).encode()
        self.configure()

    def configure(self, raw=None):
        self.http.reset_mock()
        self.http.side_effect = [self.meta, self.commit.encode(), raw or self.lines]

    def cli(self, *args, success=True):
        with (
            contextlib.redirect_stdout(io.StringIO()) as out,
            contextlib.redirect_stderr(io.StringIO()) as err,
        ):
            self.assertEqual(app.main(list(args)), 0 if success else 2, err.getvalue())
        self.assertNotIn("NOT_FOR_THE_MODEL", err.getvalue() + out.getvalue())
        self.assertNotIn("NEVER_RETAIN", err.getvalue() + out.getvalue())
        return out.getvalue(), err.getvalue()

    def imported(self):
        out, _ = self.cli("--questions", self.link, "--out", str(self.folder))
        self.assertNotIn("Wie", out)
        self.assertNotIn("example.jsonl", out)
        self.assertEqual(
            {p.name for p in self.folder.iterdir()}, {"questions.jsonl", "receipt.json"}
        )
        receipt = (self.folder / "receipt.json").read_bytes()
        digest = hashlib.sha256(receipt).hexdigest()
        self.assertIn(digest, out)
        self.assertIn(self.commit, out)
        manifest = json.loads(receipt)
        self.assertEqual(manifest["commit"], self.commit)
        self.assertEqual(
            manifest["source_sha256"], hashlib.sha256(self.lines).hexdigest()
        )
        self.assertFalse(manifest["ready_to_score"])
        self.assertEqual(manifest["model_calls"], 0)
        self.assertEqual(manifest["rows"], 2)
        return digest

    project = "https://github.com/test-org/demo"

    def browse(self, files=None, *, extra=None):
        rows = [
            {"type": "blob", "mode": "100644", "path": "training.jsonl", "size": 180},
            {
                "type": "blob",
                "mode": "100644",
                "path": "data/test.jsonl",
                "size": len(self.lines),
            },
            {
                "type": "blob",
                "mode": "100644",
                "path": "examples/questions.json",
                "size": 222,
            },
            {"type": "blob", "mode": "100644", "path": "data/answers.json", "size": 33},
            {"type": "blob", "mode": "100644", "path": "data/dev.json", "size": 0},
            {
                "type": "blob",
                "mode": "100644",
                "path": "data/tasks.json",
                "size": app.MAX_DATA + 1,
            },
            {
                "type": "blob",
                "mode": "100644",
                "path": "data/NOT_FOR_THE_MODEL/../test.json",
                "size": 123,
            },
            {"type": "blob", "mode": "120000", "path": "data/prompts.json", "size": 33},
            {
                "type": "blob",
                "mode": "100755",
                "path": "data/executable-task.json",
                "size": 37,
            },
            {"type": "tree", "mode": "040000", "path": "data"},
        ]
        index = {
            "tree": rows if files is None else files,
            "truncated": False,
            "sha": "be" * 20,
        }
        index.update(extra or {})
        self.http.reset_mock()
        self.http.side_effect = [
            self.meta,
            self.commit.encode(),
            json.dumps(index).encode(),
            self.meta,
            self.lines,
        ]

    def test_project_chooser_pins_metadata_before_showing_safe_candidates(self):
        self.browse()
        with patch("builtins.input", return_value="1") as select:
            out, _ = self.cli(
                "--pick-questions", self.project + "/", "--out", str(self.folder)
            )
        select.assert_called_once()
        self.assertIn("1. data/test.jsonl", out)
        self.assertIn("2. examples/questions.json", out)
        for not_data in (
            "answers",
            "training",
            "data/dev",
            "data/tasks",
            "data/prompts",
            "executable",
            "Wie ",
        ):
            self.assertNotIn(not_data, out)
        self.assertEqual(self.http.call_count, 5)
        for request in self.http.call_args_list:
            self.assertEqual(request.args[0], "api.github.com")
        paths = [call.args[1] for call in self.http.call_args_list]
        self.assertEqual(paths[1], "/repos/test-org/demo/commits/HEAD")
        self.assertEqual(
            paths[2], f"/repos/test-org/demo/git/trees/{self.commit}?recursive=1"
        )
        self.assertEqual(
            paths[-1],
            f"/repos/test-org/demo/contents/data/test.jsonl?ref={self.commit}",
        )
        self.assertEqual(self.http.call_args_list[-1].args[2], app.MAX_DATA)
        receipt = json.loads((self.folder / "receipt.json").read_bytes())
        self.assertEqual(
            receipt["source"],
            self.project + "/blob/" + self.commit + "/data/test.jsonl",
        )
        self.assertEqual(receipt["rows"], 2)
        self.assertFalse(receipt["ready_to_score"])
        self.assertEqual(receipt["model_calls"], 0)
        self.assertNotIn(
            b"NOT_FOR_THE_MODEL", (self.folder / "questions.jsonl").read_bytes()
        )

    def test_single_candidate_still_needs_a_choice_and_never_uses_an_invalid_index(
        self,
    ):
        for choice in (
            "",
            "0",
            "2",
            "-1",
            "1.0",
            "01",
            " 1",
            "1;NOT_FOR_THE_MODEL",
            None,
        ):
            self.browse(
                [{"type": "blob", "mode": "100644", "path": "test.jsonl", "size": 32}]
            )
            with patch(
                "builtins.input",
                return_value=choice,
                side_effect=EOFError if choice is None else None,
            ):
                self.cli(
                    "--pick-questions",
                    self.project,
                    "--out",
                    str(self.folder),
                    success=False,
                )
            self.assertEqual(self.http.call_count, 3)
            self.assertFalse(self.folder.exists())

    def test_chooser_rejects_bad_metadata_and_never_echoes_a_path_before_validation(
        self,
    ):
        row = {
            "type": "blob",
            "mode": "100644",
            "path": "NOT_FOR_THE_MODEL/test.jsonl",
            "size": 12,
        }
        for extra in (
            {"truncated": True},
            {"tree": []},
            {"tree": None},
            {"tree": [None]},
            {"tree": [row, row]},
            {"tree": [{**row, "size": False}]},
            {"tree": [{**row, "path": "NOT_FOR_THE_MODEL/\033[2Jtest.jsonl"}]},
            {"tree": [{**row, "path": "test-%2Fsecret.jsonl"}]},
            {"tree": [{**row, "path": "root/.env/test.jsonl"}]},
            {"tree": [{**row, "path": "gold/test.jsonl"}]},
            {"tree": [{**row, "path": "foo" * 111 + "/test.jsonl"}]},
            {
                "tree": [
                    {**row, "path": f"NOT_FOR_THE_MODEL/{i}/test.jsonl"}
                    for i in range(65)
                ]
            },
        ):
            self.browse(extra=extra)
            with patch(
                "builtins.input", side_effect=AssertionError("unexpected selection")
            ):
                self.cli(
                    "--pick-questions",
                    self.project,
                    "--out",
                    str(self.folder),
                    success=False,
                )
            self.assertEqual(self.http.call_count, 3)
            self.assertFalse(self.folder.exists())

    def test_chooser_never_discloses_or_reads_untrusted_project_links_or_credentials(
        self,
    ):
        self.browse()
        for suffix in (
            ".git",
            "/tree/main",
            "/blob/main/test.json",
            "?token=NOT_FOR_THE_MODEL",
            "#private",
            "/..",
            "/a",
        ):
            self.cli("--pick-questions", self.project + suffix, success=False)
        self.cli("--pick-questions", "https://github.com.other.test/a/b", success=False)
        self.cli("--pick-questions", self.project, "--inspect", success=False)
        self.cli(
            "--pick-questions", self.project, "--out", str(self.root), success=False
        )
        self.http.assert_not_called()
        for metadata, count in (
            ([b'{"private":true}'], 1),
            ([self.meta, b"NOT_FOR_THE_MODEL"], 2),
        ):
            self.http.reset_mock()
            self.http.side_effect = metadata
            self.cli("--pick-questions", self.project, success=False)
            self.assertEqual(self.http.call_count, count)

    def test_pins_before_fetching_public_data_and_excludes_reference_fields(self):
        digest = self.imported()
        calls = self.http.call_args_list
        self.assertEqual(len(calls), 3)
        self.assertEqual([x.args[0] for x in calls], ["api.github.com"] * 3)
        self.assertEqual(
            [x.args[1] for x in calls],
            [
                "/repos/test-org/demo",
                "/repos/test-org/demo/commits/main",
                "/repos/test-org/demo/contents/data/example.jsonl?ref=" + self.commit,
            ],
        )
        self.assertTrue(all(x.args[2] <= 8388608 for x in calls))
        kept = (self.folder / "questions.jsonl").read_bytes()
        self.assertNotIn(b"NOT_FOR_THE_MODEL", kept)
        self.assertNotIn(b"NEVER_RETAIN", kept)
        self.assertEqual(
            [json.loads(line) for line in kept.splitlines()],
            [
                {"id": "T2", "prompt": "Wie spät?"},
                {"id": "row-2", "prompt": "Second\nline"},
            ],
        )
        self.cli("--verify", str(self.folder), success=False)
        again = self.root / "again"
        self.http.side_effect = [self.meta, self.lines]
        self.cli(
            "--questions", self.link.replace("main", self.commit), "--out", str(again)
        )
        self.assertEqual(
            hashlib.sha256((again / "receipt.json").read_bytes()).hexdigest(), digest
        )

    def test_offline_export_is_two_frames_without_tools_or_instructions_from_metadata(
        self,
    ):
        digest = self.imported()
        args = ["--check-questions", str(self.folder), "--receipt", digest]
        self.http.side_effect = AssertionError("offline only")
        report, _ = self.cli(*args)
        self.assertIn("2", report)
        self.assertNotIn("Wie", report)
        out, _ = self.cli(*args, "--row", "2")
        policy, message = [json.loads(line) for line in out.splitlines()]
        self.assertEqual(set(policy), {"policy", "tools"})
        self.assertEqual(policy["tools"], [])
        self.assertNotIn("Second", policy["policy"])
        self.assertEqual(message, {"role": "user", "content": "Second\nline"})
        for value in ("0", "3", "-1", "1.5", "bad"):
            text, _ = self.cli(*args, "--row", value, success=False)
            self.assertFalse(text)
        for unsupported in (
            ["--row", "1"],
            ["--receipt", digest],
            ["--check-questions", str(self.folder)],
            ["--questions", self.link, "--row", "1"],
            [*args, "--out", str(self.root)],
        ):
            self.cli(*unsupported, success=False)

    def test_partial_or_ambiguous_sets_never_become_ready(self):
        for raw in (
            b"[]",
            b"false",
            b"{}",
            b'{"prompt":false}',
            b"<html>failure</html>",
            b'{"prompt":"a","question":"b"}',
            b'{"prompt":"a","prompt":"b"}',
            b'{"prompt":"a","id":true}',
            b'{"prompt":"a","id":"../unsafe"}',
            b'{"prompt":"a"}\n{"prompt":"b","id":"row-1"}',
            b'{"prompt":"a"}\n{"answer":"test"}',
            b'{"prompt":"\\ud800"}',
            b'{"prompt":"\\u0000"}',
            b'{"prompt":"   "}',
            b'{"prompt":"x","score":NaN}',
            b'{"prompt":"' + b"x" * 70000 + b'"}',
            b'{"prompt":"x"}\n' * 10001,
            b'{"prompt":"\xff"}',
            b'{"prompt":"x"}\n\n{"prompt":"y"}',
        ):
            with self.subTest(size=len(raw)):
                self.configure(raw)
                self.cli(
                    "--questions", self.link, "--out", str(self.folder), success=False
                )
                self.assertFalse(self.folder.exists())

    def test_json_task_lists_are_data_only_and_reject_extra_interpretations(self):
        for value in (
            b'[{"instruction":"Use 12", "id":12}]',
            b'{"tasks":[{"prompt":"Use 12","task_id":12}]}',
        ):
            self.assertEqual(
                app.question_rows(value, "json"), [{"id": "12", "prompt": "Use 12"}]
            )
        for raw in (
            b'{"tasks":[],"questions":[]}',
            b'{"questions":[{"prompt":"x","task_id":7,"id":1}]}',
        ):
            with self.assertRaises(app.Hold):
                app.question_rows(raw, "json")

    def test_strict_file_selectors_precede_all_network_access(self):
        for link in [
            self.link + "?token=NOT_FOR_THE_MODEL",
            self.link + "#secret",
            self.link.replace("github.com", "github.com.example.org"),
            self.link.replace("github.com", "NOT_FOR_THE_MODEL@github.com"),
            self.link.replace("/data/", "/.git/"),
            self.link.replace("/data/", "/../"),
            self.link.replace("/data/", "/%2e%2e/"),
            self.link.replace("main/", "evil~ref/"),
            self.link.replace("jsonl", "py"),
            self.link.replace("/demo/", "/demo.git/"),
            self.link.replace("https:", "http:"),
            self.link + " ",
            self.link + "\n",
            "https://127.0.0.1/repos/a/b",
            self.link.replace("/data/", "//"),
        ]:
            with self.subTest(link=link):
                self.cli("--questions", link, "--out", str(self.folder), success=False)
        self.http.assert_not_called()
        self.assertFalse(self.folder.exists())

    def test_private_redirected_or_unpinned_sources_stop(self):
        for replies in [
            [self.meta.replace(b"false", b"true")],
            [self.meta.replace(b"public", b"private")],
            [self.meta.replace(b"demo", b"other")],
            [b"{}"],
            [self.meta, b"free-form response"],
            [self.meta, b"c" * 41],
        ]:
            self.http.side_effect = replies
            self.cli("--questions", self.link, "--out", str(self.folder), success=False)
            self.assertFalse(self.folder.exists())

    def test_offline_review_requires_an_external_receipt_and_cannot_overwrite(self):
        digest = self.imported()
        self.http.side_effect = AssertionError("no overwrite, no new requests")
        self.cli("--questions", self.link, "--out", str(self.folder), success=False)
        args = ["--check-questions", str(self.folder), "--row", "1", "--receipt"]
        for wrong in ("0" * 64, "cat", "1" * 63):
            self.cli(*args, wrong, success=False)
        extra = self.folder / "extra"
        extra.write_text("text")
        self.cli(*args, digest, success=False)
        extra.unlink()
        for file in ("questions.jsonl", "receipt.json"):
            path = self.folder / file
            original = path.read_bytes()
            path.write_bytes(original + b"\n")
            self.cli(*args, digest, success=False)
            path.write_bytes(original)
        if os.name != "nt":
            path = self.folder / "questions.jsonl"
            moved = path.rename(self.root / "elsewhere")
            path.symlink_to(moved)
            self.cli(*args, digest, success=False)

    def test_bad_arguments_are_never_echoed_and_do_not_issue_requests(self):
        out, err = self.cli(
            "--questions", self.link, "--receipt", "NOT_FOR_THE_MODEL", success=False
        )
        self.assertNotIn("NOT_FOR_THE_MODEL", out + err)
        self.http.assert_not_called()

    dataset = "https://huggingface.co/datasets/group/public-set"

    def dataset_metadata(self, files=None, **changes):
        doc = {
            "id": "group/public-set",
            "private": False,
            "gated": False,
            "disabled": False,
            "sha": self.commit,
            "siblings": files
            if files is not None
            else [{"rfilename": "data/input.jsonl", "size": len(self.lines)}],
        }
        doc.update(changes)
        return json.dumps(doc).encode()

    def test_paste_is_offline_until_explicit_choice_and_hides_bad_input(self):
        for link in [
            self.link,
            self.dataset,
            self.project,
            self.dataset + "/blob/main/data/input.jsonl",
            "https://github.com/sierra-research/tau2-bench",
            "https://huggingface.co/datasets/internlm/WildClawBench-Harbor",
        ]:
            for answer in ["", "not a choice", "0", "01", "1\n", EOFError()]:
                with patch("builtins.input", side_effect=[link, answer]) as ask:
                    out, _ = self.cli("--out", str(self.folder), success=False)
                self.assertEqual(ask.call_count, 2)
                self.assertIn("1.", out)
                self.http.assert_not_called()
        for bad in [
            self.link + "?secret=NEVER_RETAIN",
            self.dataset + "#NEVER_RETAIN",
            self.project + ".git",
            "https://github.com/NEVER_RETAIN@user/repo",
            "https://example.invalid/data.jsonl",
            "http://127.0.0.1",
            self.project + "/tree/experimental",
        ]:
            with patch("builtins.input", side_effect=[bad]) as ask:
                self.cli("--out", str(self.folder), success=False)
            ask.assert_called_once()
            self.http.assert_not_called()
        self.assertEqual(list(self.root.iterdir()), [])

    def test_paste_project_requires_a_second_choice_for_the_split(self):
        self.browse()
        with patch("builtins.input", side_effect=[self.project, "2", ""]) as ask:
            out, _ = self.cli("--out", str(self.folder), success=False)
        self.assertEqual(ask.call_count, 3)
        self.assertIn("data/test.jsonl", out)
        self.assertFalse(self.folder.exists())
        self.assertEqual(self.http.call_count, 3)
        self.http.reset_mock()
        self.browse()
        with patch("builtins.input", side_effect=[self.project, "2", "1"]):
            self.cli("--out", str(self.folder))
        self.assertEqual(self.http.call_count, 5)
        verified = self.imported_receipt_digest()
        self.assertEqual(len(verified), 64)

    def test_paste_dataset_inspection_and_file_input_stay_separate(self):
        info = self.dataset_metadata()
        self.http.side_effect = [info, info, self.lines]
        with patch("builtins.input", side_effect=[self.dataset, "1"]):
            out, _ = self.cli()
        self.assertIn("Metadata only", out)
        self.assertEqual(self.http.call_count, 1)
        self.assertEqual(list(self.root.iterdir()), [])
        link = self.dataset + "/blob/main/data/input.jsonl"
        with patch("builtins.input", side_effect=[link, "1"]):
            self.cli("--out", str(self.folder))
        self.assertEqual(self.http.call_count, 3)
        self.assertNotIn(
            b"NEVER_RETAIN", (self.folder / "questions.jsonl").read_bytes()
        )

    def test_paste_reviewed_profile_uses_pinned_source_and_offline_modes(self):
        link = "https://huggingface.co/datasets/internlm/WildClawBench-Harbor"
        with patch("builtins.input", side_effect=[link]) as ask:
            out, _ = self.cli("--plan")
        self.assertIn(app.PROFILES["wild"].commit, out)
        ask.assert_called_once()
        with (
            patch("builtins.input", side_effect=[link, "1"]),
            patch.object(app, "prepare", return_value="Prepared") as run,
        ):
            self.cli("--out", str(self.folder))
        run.assert_called_once_with(app.PROFILES["wild"], self.folder, None)
        self.http.assert_not_called()
        self.cli(self.project, success=False)
        self.cli(self.link, success=False)
        self.http.assert_not_called()

    def test_dataset_link_pins_a_public_revision_before_reading_one_file(self):
        self.http.side_effect = [self.dataset_metadata(), self.lines]
        link = self.dataset + "/blob/main/data/input.jsonl"
        with patch.dict(os.environ, {"HF_TOKEN": "NEVER_RETAIN"}):
            result, _ = self.cli("--questions", link, "--out", str(self.folder))
        self.assertEqual(self.http.call_count, 2)
        paths = [call.args[:2] for call in self.http.call_args_list]
        self.assertEqual(
            paths,
            [
                (
                    "huggingface.co",
                    "/api/datasets/group/public-set/revision/main?blobs=true",
                ),
                (
                    "huggingface.co",
                    f"/datasets/group/public-set/raw/{self.commit}/data/input.jsonl",
                ),
            ],
        )
        self.assertLessEqual(self.http.call_args_list[1].args[2], app.MAX_DATA)
        digest = self.imported_receipt_digest()
        self.assertIn(digest, result)
        meta = json.loads((self.folder / "receipt.json").read_bytes())
        self.assertEqual(
            meta["source"], link.replace("/main/", "/" + self.commit + "/")
        )
        self.assertEqual(meta["source_sha256"], hashlib.sha256(self.lines).hexdigest())
        self.assertIs(meta["ready_to_score"], False)
        self.assertNotIn(
            b"NEVER_RETAIN", (self.folder / "questions.jsonl").read_bytes()
        )
        self.http.side_effect = AssertionError("offline recheck must not use a network")
        out, _ = self.cli(
            "--check-questions", str(self.folder), "--receipt", digest, "--row", "2"
        )
        a, b = map(json.loads, out.splitlines())
        self.assertEqual(a["tools"], [])
        self.assertEqual(b, {"role": "user", "content": "Second\nline"})

    def imported_receipt_digest(self):
        return hashlib.sha256((self.folder / "receipt.json").read_bytes()).hexdigest()

    def test_dataset_inspection_and_selection_use_metadata_only_until_confirmed(self):
        rows = [
            {"rfilename": name, "size": len(self.lines), **other}
            for name, other in (
                ("data/input.jsonl", {}),
                ("train/test.jsonl", {}),
                ("other/test.jsonl", {"lfs": {}}),
                ("zero/test.jsonl", {"xetHash": "abc"}),
                ("hidden/test.jsonl", {"size": app.MAX_DATA + 1}),
                ("answers.json", {}),
                ("tests.py", {}),
                ("Files.parquet", {}),
                ("a\nb/test.jsonl", {}),
            )
        ]
        info = self.dataset_metadata(rows)
        self.http.side_effect = [info, info]
        out, _ = self.cli("--inspect", self.dataset)
        self.assertIn(self.commit, out)
        self.assertNotIn("input.jsonl", out)
        with patch("builtins.input", return_value=""):
            out, _ = self.cli("--pick-questions", self.dataset, success=False)
        self.assertIn("1. data/input.jsonl", out)
        self.assertNotIn("2.", out)
        self.assertEqual(self.http.call_count, 2)
        self.assertEqual(list(self.root.iterdir()), [])
        self.http.reset_mock()
        self.http.side_effect = [info, info, self.lines]
        with patch("builtins.input", return_value="1"):
            self.cli("--pick-questions", self.dataset + "/", "--out", str(self.folder))
        self.assertEqual(self.http.call_count, 3)
        self.assertTrue(
            self.http.call_args_list[1]
            .args[1]
            .endswith("/revision/" + self.commit + "?blobs=true")
        )
        self.assertIn("/raw/" + self.commit + "/", self.http.call_args_list[2].args[1])
        direct = self.root / "direct"
        self.http.side_effect = [info, self.lines]
        self.cli(
            "--questions",
            self.dataset + "/blob/" + self.commit + "/data/input.jsonl",
            "--out",
            str(direct),
        )
        for filename in ("receipt.json", "questions.jsonl"):
            self.assertEqual(
                (direct / filename).read_bytes(), (self.folder / filename).read_bytes()
            )

    def test_dataset_account_or_revision_mismatch_stops_before_raw_content(self):
        row = {"rfilename": "data/input.jsonl", "size": len(self.lines)}
        for changes in [
            {"private": True},
            {"disabled": True},
            {"gated": "manual"},
            {"gated": None},
            {"private": 0},
            {"sha": "main"},
            {"sha": "a" * 40},
            {"id": "Group/public-set"},
            {"id": "group/other"},
            {"siblings": None},
            {"siblings": [row, row]},
            {"siblings": [None]},
            {"siblings": []},
            *(
                {"siblings": [row | {k: v}]}
                for k, v in (
                    ("lfs", {}),
                    ("xetHash", "a"),
                    ("size", True),
                    ("size", 0),
                    ("size", app.MAX_DATA + 1),
                )
            ),
        ]:
            self.http.reset_mock()
            self.http.side_effect = [self.dataset_metadata(**changes)]
            link = self.dataset + "/blob/" + self.commit + "/data/input.jsonl"
            self.cli("--questions", link, "--out", str(self.folder), success=False)
            self.assertEqual(self.http.call_count, 1)
            self.assertFalse(self.folder.exists())

    def test_dataset_does_not_infer_hidden_or_oversize_content(self):
        for raw in (
            self.lines + b"\n",
            self.lines[:-1],
            b"version https://git-lfs.github.com/spec/v1\noid sha256:"
            + b"c" * 64
            + b"\nsize 12\n",
        ):
            size = len(raw) if raw.startswith(b"version") else len(self.lines)
            self.http.side_effect = [
                self.dataset_metadata(
                    [{"rfilename": "data/input.jsonl", "size": size}]
                ),
                raw,
            ]
            self.cli(
                "--questions",
                self.dataset + "/blob/main/data/input.jsonl",
                "--out",
                str(self.folder),
                success=False,
            )
            self.assertFalse(self.folder.exists())

    def test_dataset_branch_cannot_move_between_choice_and_download(self):
        self.http.side_effect = [
            self.dataset_metadata(),
            self.dataset_metadata(sha="0" * 40),
        ]
        with patch("builtins.input", return_value="1"):
            self.cli(
                "--pick-questions",
                self.dataset,
                "--out",
                str(self.folder),
                success=False,
            )
        self.assertEqual(self.http.call_count, 2)
        self.assertFalse(self.folder.exists())

    def test_dataset_requires_a_clean_public_link_before_network_or_output(self):
        link = self.dataset + "/blob/main/data/input.jsonl"
        for bad in (
            link + "/extra",
            link + "?access_token=NEVER_RETAIN",
            link + "#L1",
            link.replace("/blob/", "/resolve/"),
            link.replace("/blob/", "/raw/"),
            link.replace("/main/", "/master/"),
            link.replace("/datasets/", "/spaces/"),
            link.replace("group/", "%2e%2e/"),
            link.replace(".co/", ".co.invalid/"),
            link.replace("/data/", "/../"),
            link.replace("huggingface", "NEVER_RETAIN@huggingface"),
            link.replace("input.jsonl", "no.parquet"),
            link.replace("input", "input;id"),
            link.replace("https:", "http:"),
        ):
            self.cli("--questions", bad, success=False)
        for flag in ("--inspect", "--pick-questions"):
            for bad in (
                self.dataset + "?token=NEVER_RETAIN",
                self.dataset + "/tree/main",
                self.dataset.replace("/datasets/", "/"),
                self.dataset + ".git",
            ):
                self.cli(flag, bad, success=False)
        self.http.assert_not_called()


class PublicTransport(unittest.TestCase):
    def setUp(self):
        self.origin = app.download

    def test_dataset_requests_do_not_use_the_reviewers_tokens_or_send_inputs(self):
        class Response(io.BytesIO):
            status = 200

            def getheader(self, name, default=None):
                return default

        version = "7" * 40
        raw = b'{"question":"does this reach any server?"}'
        info = json.dumps(
            {
                "id": "a/b",
                "sha": version,
                "gated": False,
                "private": False,
                "disabled": False,
                "siblings": [{"rfilename": "test.jsonl", "size": len(raw)}],
            }
        ).encode()
        with (
            patch("urllib.request.getproxies", return_value={}),
            patch("urllib.request.build_opener") as factory,
            patch.dict(
                os.environ,
                {
                    k: "LOCAL_TEST_MARKER"
                    for k in (
                        "HF_TOKEN",
                        "HUGGING_FACE_HUB_TOKEN",
                        "GITHUB_TOKEN",
                        "OPENROUTER_API_KEY",
                    )
                },
            ),
        ):
            factory.return_value.open.side_effect = [Response(info), Response(raw)]
            data, receipt = app.fetch_questions(
                "https://huggingface.co/datasets/a/b/blob/main/test.jsonl"
            )
            sent = [args.args[0] for args in factory.return_value.open.call_args_list]
        self.assertEqual(
            [x.full_url for x in sent],
            [
                "https://huggingface.co/api/datasets/a/b/revision/main?blobs=true",
                "https://huggingface.co/datasets/a/b/raw/" + version + "/test.jsonl",
            ],
        )
        self.assertNotIn("LOCAL_TEST_MARKER", str((data, receipt)))
        for req in sent:
            self.assertEqual(req.get_method(), "GET")
            self.assertIsNone(req.data)
            self.assertEqual(
                {name.lower() for name, _ in req.header_items()},
                {"accept", "accept-encoding", "user-agent", "connection"},
            )
            self.assertNotIn("LOCAL_TEST_MARKER", str(req.header_items()))

    def test_reject_redirects_and_credentialed_proxies(self):
        with self.assertRaises(app.Hold):
            app.NoRedirect().redirect_request(
                None, None, 302, "", "", "https://example.org/"
            )
        with (
            patch(
                "urllib.request.getproxies",
                return_value={"https": "http://user:pass@proxy.invalid"},
            ),
            self.assertRaises(app.Hold),
        ):
            self.origin("api.github.com", "/path", 128)
        with self.assertRaises(app.Hold):
            self.origin("example.org", "/path", 128)

    def test_response_status_encoding_and_size_are_enforced(self):
        class Response(io.BytesIO):
            def getheader(self, k, default=None):
                return headers.get(k, default)

        for status, headers, good in (
            (200, {}, True),
            (200, {"Content-Length": "5"}, True),
            (302, {}, False),
            (403, {}, False),
            (200, {"Content-Length": "4"}, False),
            (200, {"Content-Encoding": "gzip"}, False),
            (200, {"Content-Length": "99999"}, False),
            (200, {"Content-Length": "-1"}, False),
        ):
            with (
                self.subTest(status=status, headers=headers),
                patch("urllib.request.build_opener") as factory,
            ):
                response = Response(b"input")
                response.status = status
                factory.return_value.open.return_value = response
                with patch("urllib.request.getproxies", return_value={}):
                    if good:
                        self.assertEqual(
                            self.origin("api.github.com", "/path", 5), b"input"
                        )
                    else:
                        with self.assertRaises(app.Hold):
                            self.origin("api.github.com", "/path", 5)
                sent = factory.return_value.open.call_args[0][0]
                self.assertEqual(sent.full_url, "https://api.github.com/path")
                self.assertNotIn("Authorization", sent.headers)
                self.assertNotIn("Cookie", sent.headers)
                self.assertEqual(sent.get_method(), "GET")
                self.assertIsNone(sent.data)


if __name__ == "__main__":
    unittest.main()
