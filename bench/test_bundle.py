# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""The offline review ZIP is deterministic, small and independent of the application."""

import hashlib
import io
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
from build_review import FILES, ROOT, archive

RELEASE = "fa17beef" * 5


class PublicSource(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.space = Path(temp.name)

    def test_exact_content_after_extraction_without_the_rest_of_the_product(self):
        self.assertIn("lib/lukas-core/LICENSE", FILES)
        self.assertIn("lib/lukas-core/NOTICE", FILES)
        name, data = archive(RELEASE)
        self.assertEqual((name, data), archive(RELEASE))
        self.assertLess(len(data), 650000)
        self.assertEqual(name, "lukas-review-" + RELEASE[:12] + ".zip")
        prefix = name[:-4] + "/"
        # This archive was built from our own explicit allowlist in this process.
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            self.assertEqual(
                sorted(z.namelist()),
                sorted(prefix + x for x in [*FILES, "START.md", "MANIFEST.json"]),
            )
            self.assertEqual(len(set(z.namelist())), len(z.namelist()))
            manifest = json.loads(z.read(prefix + "MANIFEST.json"))
            self.assertEqual(manifest["commit"], RELEASE)
            self.assertFalse(manifest["ready_to_score"])
            for i in z.infolist():
                self.assertTrue(i.filename.startswith(prefix))
                self.assertNotIn("..", i.filename)
                self.assertTrue(stat.S_ISREG(i.external_attr >> 16))
                path = i.filename[len(prefix) :]
                self.assertFalse(path.endswith((".dll", ".so", ".env", ".exe", ".pyc")))
                if path == "MANIFEST.json":
                    continue
                payload = z.read(i.filename)
                self.assertEqual(
                    manifest["sha256"][path], hashlib.sha256(payload).hexdigest()
                )
                if path in FILES:
                    self.assertEqual((ROOT / path).read_bytes(), payload)
            z.extractall(self.space)
        root = self.space / prefix
        node = shutil.which("node")
        self.assertTrue(node)
        self.assertFalse((root / "node_modules").exists())
        self.assertFalse((root / "artifacts").exists())
        fake = "ignored-in-the-packaged-worker"
        env = {
            k: os.environ[k]
            for k in ("PATH", "TMPDIR", "SYSTEMROOT")
            if k in os.environ
        }
        env["OWNER_MODEL_KEY"] = fake
        commands = [
            [sys.executable, "-I", "-S", "-B", "bench/test_review.py"],
            [
                sys.executable,
                "-I",
                "-S",
                "-B",
                "bench/prepare.py",
                "--plan",
                "https://github.com/sierra-research/tau2-bench",
            ],
            [node, "--experimental-strip-types", "--test", "bench/agent.test.mjs"],
        ]
        for cmd in commands:
            with self.subTest(script=cmd[-1]):
                result = subprocess.run(
                    cmd, cwd=root, env=env, capture_output=True, timeout=60, check=False
                )
                output = result.stdout + result.stderr
                self.assertNotIn(fake.encode(), output)
                self.assertEqual(result.returncode, 0, output[-1200:])

    def check_download(self, *args, valid=False):
        marker = "NOT_FOR_OUTPUT"
        cmd = [sys.executable, "-I", "-S", "-B", str(BASE / "build_review.py")]
        before = set(self.space.iterdir())
        result = subprocess.run(
            [*cmd, *args],
            cwd=self.space,
            timeout=10,
            capture_output=True,
            check=False,
        )
        self.assertEqual(before, set(self.space.iterdir()))
        self.assertNotIn(marker.encode(), result.stdout + result.stderr)
        self.assertEqual(result.returncode, 0 if valid else 2, result.stderr[-300:])
        if valid:
            self.assertIn(b"MATCH", result.stdout)
            self.assertEqual(result.stderr, b"")
        else:
            self.assertIn(b"HOLD", result.stderr)
            self.assertEqual(result.stdout, b"")
        return result.stdout

    def test_compare_download_before_opening_or_extracting_it(self):
        _, data = archive(RELEASE)
        candidate = self.space / "NOT_FOR_OUTPUT.zip"
        candidate.write_bytes(data)
        flags = ["--revision", RELEASE, "--check-zip", str(candidate)]
        out = self.check_download(*flags, valid=True)
        self.assertIn(hashlib.sha256(data).hexdigest().encode(), out)
        self.assertEqual(candidate.read_bytes(), data)
        self.check_download("--revision", "33" * 20, "--check-zip", str(candidate))
        self.check_download("--check-zip", str(candidate))
        self.check_download("--revision", "main", "--check-zip", str(candidate))
        self.check_download(*flags, "--check-starter", str(candidate))
        self.check_download("--revision", RELEASE, "--chec", str(candidate))
        self.check_download("--check-starter", str(candidate))
        for bad in (data[:-1], data + b"x", data[:100] + bytes(8) + data[108:]):
            candidate.write_bytes(bad)
            self.check_download(*flags)
        candidate.write_bytes(data)
        with zipfile.ZipFile(candidate, "a") as z:
            z.writestr("extra", "modified")
        self.check_download(*flags)

    def test_compare_starter_as_plain_bytes_and_reject_links_or_special_files(self):
        candidate = self.space / "NOT_FOR_OUTPUT.py"
        flags = ["--check-starter", str(candidate)]
        self.check_download(*flags)
        self.check_download("--check-starter", str(self.space))
        source = (ROOT / "bench/prepare.py").read_bytes()
        candidate.write_bytes(source)
        out = self.check_download(*flags, valid=True)
        self.assertIn(hashlib.sha256(source).hexdigest().encode(), out)
        candidate.write_bytes(b"raise SystemExit('NOT_FOR_OUTPUT')\n")
        self.check_download(*flags)
        candidate.unlink()
        candidate.symlink_to(ROOT / "bench/prepare.py")
        self.check_download(*flags)
        if hasattr(os, "mkfifo"):
            candidate.unlink()
            os.mkfifo(candidate)
            self.check_download(*flags)

    def test_no_ambient_files_and_no_symlinks(self):
        for item in FILES:
            path = self.space / item
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes((ROOT / item).read_bytes())
        key = self.space / ".env"
        key.write_bytes(b"fixture that should not enter the release")
        self.assertEqual(archive(RELEASE), archive(RELEASE, self.space))
        for bad in ["main", "../x", "f" * 39, "a" * 41, "0" * 40]:
            with self.assertRaises(ValueError):
                archive(bad, self.space)
        secret = self.space / "bench/agent.mjs"
        secret.unlink()
        secret.symlink_to(key)
        with self.assertRaises(ValueError):
            archive(RELEASE, self.space)


if __name__ == "__main__":
    unittest.main()
