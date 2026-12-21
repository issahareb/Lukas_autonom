# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Strict single-task verdict parsing shared by guarded and historical tools."""
from run_receipts import exists
from sealed_patch import require


def historical_only(bench, work, run, iid, folder=None):
    artifacts = bench / "artifacts" / run
    task = artifacts / iid
    reports = work / "logs/run_evaluation" / run
    for path in (bench / "artifacts", artifacts, task, task / "lukas", work / "logs",
                 work / "logs/run_evaluation", reports):
        require(not path.is_symlink() and (not path.exists() or path.is_dir()), "Invalid run directory")
    for marker in (artifacts / ".synthetic", task / ".synthetic", reports / ".synthetic",
                   work / (".frozen-" + run), artifacts / "contract.json", artifacts / ".guard.lock",
                   task / "dispatch.json", task / "intent.json", task / "grading.json"):
        require(not exists(marker), "Use pilot.py for guarded runs. Synthetic results cannot be scored.")
    if folder is not None:
        require(not exists(folder / ".synthetic") and folder.parent.name != "synthetic",
                "Synthetic results cannot be scored")
    return task, reports


def verdict(report, iid, synthetic=False):
    require(isinstance(report, dict) and list(report) == [iid] and isinstance(report[iid], dict),
            "Foreign or invalid evaluation")
    data = report[iid]
    require(type(data.get("resolved")) is bool and data.get("synthetic", False) is synthetic,
            "Missing verdict or wrong evaluation type")
    applied = data.get("patch_successfully_applied", True)
    require(type(applied) is bool and (applied or not data["resolved"]), "Conflicting patch verdict")
    tests = data.get("tests_status", {})
    require(isinstance(tests, dict), "Invalid test record")
    failures = []
    for group in ("FAIL_TO_PASS", "PASS_TO_PASS"):
        result = tests.get(group, {})
        require(isinstance(result, dict), "Invalid test group")
        failed = result.get("failure", [])
        require(isinstance(failed, list) and all(isinstance(s, str) for s in failed)
                and (not failed or not data["resolved"]), "Invalid or conflicting test failures")
        failures.append(failed)
    outcome = "resolved" if data["resolved"] else ("unresolved" if applied else "patch_not_applied")
    return outcome, *failures
