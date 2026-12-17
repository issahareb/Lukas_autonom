# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Re-grade a private copy of a completed run. Prohibit inference in this test."""
import fcntl
import json
from pathlib import Path
import shutil
import sys
import tempfile
from unittest.mock import patch

from pilot import run, TASKS
from stage import digest


def verify(repo, source):
    with tempfile.TemporaryDirectory() as tmp, patch(
        "pilot.execute", side_effect=AssertionError("Unexpected inference")
    ):
        out = Path(tmp) / "copy"
        reports = [key + ".json" for key in TASKS]
        shutil.copytree(source, out, ignore=lambda directory, names:
                        reports if Path(directory) == source else [])
        with (out / ".lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            try:
                run(repo, out)
            except BlockingIOError:
                pass
            else:
                raise AssertionError("Concurrent execution admitted")
        run(repo, out)
        for report in reports:
            expected = json.loads((source / report).read_text())
            actual = json.loads((out / report).read_text())
            del expected["elapsed"], actual["elapsed"]
            if expected != actual:
                raise AssertionError("Regrading changed results")
        previous = [digest(out / report) for report in reports]
        run(repo, out)
        if previous != [digest(out / report) for report in reports]:
            raise AssertionError("Completed task repeated")
        key = next(iter(TASKS))
        extra = out / (key + ".artifacts") / "files" / "changed-input"
        with extra.open("xb") as file:
            file.write(b"QA")
        try:
            run(repo, out)
        except RuntimeError as err:
            if "evidence changed" not in str(err):
                raise
        else:
            raise AssertionError("Modified workspace accepted")
    print("PASS lock, isolated regrading, skip, evidence check")


if __name__ == "__main__":
    verify(Path(sys.argv[1]), Path(sys.argv[2]))
