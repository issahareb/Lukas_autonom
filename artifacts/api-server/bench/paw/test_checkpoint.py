# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from prepare import write_checkpoint


class CheckpointTest(unittest.TestCase):
    def test_failed_writes_preserve_previous_report(self):
        with tempfile.TemporaryDirectory() as tmp:
            report = Path(tmp) / "run.json"
            write_checkpoint(report, {"round": 1})
            with self.assertRaises(ValueError):
                write_checkpoint(report, {"round": float("nan")})
            for operation in ("os.fsync", "os.replace"):
                with patch("prepare." + operation, side_effect=OSError), self.assertRaises(OSError):
                    write_checkpoint(report, {"round": 2})
            self.assertEqual(list(report.parent.iterdir()), [report])
            self.assertEqual(json.loads(report.read_bytes()), {"round": 1})
            write_checkpoint(report, {"round": 3})
            self.assertEqual(json.loads(report.read_bytes()), {"round": 3})


if __name__ == "__main__":
    unittest.main()
