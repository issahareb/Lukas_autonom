# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Synthetic fixtures only. Do not fetch any repositories or run an agent."""

import contextlib
import dataclasses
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


class PublicTransport(unittest.TestCase):
    def setUp(self):
        self.origin = app.download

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
