# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Diagnostic only. Use the actual installed SWE-bench parser on fabricated log lines."""
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace


def offline(event, args):
    if event in ("socket.connect", "socket.getaddrinfo"):
        raise RuntimeError("The parser rehearsal is offline")


def main():
    sys.addaudithook(offline)
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    os.environ.update(HF_DATASETS_OFFLINE="1", HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")
    from grader_probe import grader_digest, recover_report
    from sealed_patch import read_json, require, safe_write, sha
    digest = grader_digest()
    from swebench.harness.constants import MAP_REPO_VERSION_TO_SPECS
    from swebench.harness.grading import get_eval_report
    repo = "pytest-dev/pytest"
    iid = "synthetic__offline-0"
    version = next(iter(MAP_REPO_VERSION_TO_SPECS[repo]))
    spec = SimpleNamespace(instance_id=iid, repo=repo, version=version,
                           FAIL_TO_PASS=["test_toy.py::test_new"], PASS_TO_PASS=["test_toy.py::test_old"],
                           eval_script="echo synthetic\n")
    pred = dict(instance_id=iid, model_patch="+synthetic\n")
    for marker, expected in (("PASSED", True), ("FAILED", False)):
        with tempfile.TemporaryDirectory() as name:
            folder = Path(name)
            patch = pred["model_patch"].encode()
            script = spec.eval_script.encode()
            safe_write(folder / "patch.diff", patch)
            safe_write(folder / "eval.sh", script)
            safe_write(folder / "test_output.txt", (
                ">>>>> Start Test Output\n" + marker + " test_toy.py::test_new\n"
                "PASSED test_toy.py::test_old\n>>>>> End Test Output\n").encode())
            stamp = dict(instance_id=iid, patch_sha256=sha(patch), script_sha256=sha(script))
            recover_report(folder, stamp, spec, pred, get_eval_report)
            verdict = read_json(folder / "report.json")[iid]
            require(verdict["resolved"] is expected, "Unexpected verdict")
            print("Synthetic parser control", marker, "resolved", verdict["resolved"])
    print("Verified grading tree", digest, "no official tasks or model calls")


if __name__ == "__main__":
    main()
