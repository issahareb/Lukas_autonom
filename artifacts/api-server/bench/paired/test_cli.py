# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Smoke-test the local-only handoff including the outer checksums."""
from hashlib import sha256
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from json import loads as decode
from protocol import build, encode
from test_protocol import example
from test_receipts import record


class CommandTest(unittest.TestCase):
    def command(self, *args, status=0):
        result = subprocess.run([sys.executable, "-B", str(Path(__file__).with_name("paired.py")), *args],
                                capture_output=True, timeout=8)
        self.assertEqual(status, result.returncode, result.stderr[:180])
        return result.stdout

    def test_round_trip_holds_partial_and_detects_truncation(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            config, worlds = example(2, 1)
            plan = build(config, worlds)
            inputs = root / "input"
            inputs.write_bytes(encode(dict(config=config, worlds=worlds)))
            output = root / "plan"
            digest = decode(self.command("freeze", inputs, output))["protocol"]
            self.assertEqual(output.read_bytes(), encode(plan))
            self.command("freeze", inputs, output, status=2)
            self.assertEqual(decode(self.command("inspect", output, digest))["planned"], 6)
            self.command("inspect", output, "0" * 64, status=2)
            ledger = root / "attempts"
            rows = [encode(record(root, plan, n)) + b"\n" for n in range(6)]
            ledger.write_bytes(b"".join(rows))
            checksum = sha256(ledger.read_bytes()).hexdigest()
            args = ["audit", output, digest, root, ledger]
            report = decode(self.command(*args, checksum))
            self.assertEqual(report["use"], "development-only")
            self.assertFalse(report["public_claim"])
            self.assertEqual(report["records_sha256"], checksum)
            self.assertNotIn(str(tmp), str(report))
            ledger.write_bytes(b"".join(rows[1:]))
            self.command(*args, checksum, status=2)
            new = sha256(ledger.read_bytes()).hexdigest()
            held = decode(self.command(*args, new, status=1))
            self.assertEqual(held["use"], "hold")
            self.assertEqual(sum(r["planned"] for r in held["primary"].values()), 6)
            self.command(*args, new, "--corrections", ledger, status=2)
