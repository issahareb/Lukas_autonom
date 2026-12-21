# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Inspect explicitly selected historical runs. Never retry a fixed attempt.

Only an empty submission with a matching infrastructure error can be
superseded. Operator notes and wall times cannot turn a timeout, patch or
other agent result into a retry. The append-only state history is untouched.
"""
import argparse
import fcntl
import os
from pathlib import Path
import re
import sys
import tempfile

from sealed_patch import encode, parse, read_bytes, require, safe_write, sha


def exists(path):
    return path.exists() or path.is_symlink()


def read_ledger(path):
    if not exists(path):
        return b"", []
    raw = read_bytes(path, path.parent)
    require(not raw or raw.endswith(b"\n"), "Unfinished ledger line")
    records = [parse(line) for line in raw.splitlines()]
    for record in records:
        require(isinstance(record, dict) and isinstance(record.get("instance_id"), str) and
                re.fullmatch(r"[a-z0-9][a-z0-9_.-]*", record["instance_id"]), "Invalid task record")
    return raw, records


def historical_only(run):
    require(os.environ.get("CLAW_LEGACY_RETRY") == "1" and os.environ.get("CLAW_SINGLE_PASS") == "0"
            and os.environ.get("SWEBENCH_WORK_DIR"), "Choose an explicit historical run and grading directory")
    work = Path(os.environ["SWEBENCH_WORK_DIR"])
    require(not work.is_symlink() and not run.is_symlink() and not run.parent.is_symlink()
            and run.parent.name == "artifacts" and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", run.name)
            and run.name != "synthetic-pilot", "Invalid historical run")
    for path in (run / ".guard.lock", run / "contract.json", run / ".shell-pass",
                 work / (".frozen-" + run.name), work / (".shell-pass-" + run.name)):
        require(not exists(path), "Refusing a reserved run ID")
    for marker in ("intent.json", "dispatch.json", "capture.json", "grading.json", ".synthetic"):
        require(not any(run.glob("*/" + marker)), "Guarded or synthetic task evidence found")


def inspect(run):
    """Match the official per-task ledger to all retained submissions."""
    historical_only(run)
    _, events = read_ledger(run / "state.jsonl")
    raw, submissions = read_ledger(run / "predictions.jsonl")
    history = {}
    predictions = {}
    models = set()
    for event in events:
        iid = event["instance_id"]
        require(event.get("state") in ("patch_collected", "timeout", "failed", "eval_done") and
                event.get("run_id") == run.name and isinstance(event.get("model"), str) and event["model"]
                and type(event.get("patch_empty")) is bool, "Invalid or incomplete state")
        models.add(event["model"])
        history.setdefault(iid, []).append(event)
    for row in submissions:
        require(isinstance(row.get("model_patch"), str) and isinstance(row.get("model_name_or_path"), str),
                "Invalid prediction")
        models.add(row["model_name_or_path"])
        predictions.setdefault(row["instance_id"], []).append(row)
    require(len(models) <= 1 and history.keys() == predictions.keys(), "Unmatched prediction or model")
    retryable = set()
    for iid, entries in history.items():
        rows = predictions[iid]
        require(len(rows) <= len(entries), "Unexpected number of predictions")
        for index, event in enumerate(entries):
            incident = (event["state"] == "failed" and event["patch_empty"] and
                        event.get("error") in ("agent_finish_reason=error", "agent_finish_reason=model_error"))
            require(incident or index == len(entries) - 1, "Attempt after a final result")
            if index == len(entries) - 1 and incident:
                retryable.add(iid)
        for event, row in zip(entries[-len(rows):], rows):
            require(event["patch_empty"] is (not row["model_patch"].strip()), "Prediction does not match state")
    return raw, predictions, retryable


def pending(run, tasks):
    _, predictions, retryable = inspect(run)
    ids = read_bytes(tasks).decode("utf-8").split()
    require(ids and len(ids) == len(set(ids)) and
            all(re.fullmatch(r"[a-z0-9][a-z0-9_.-]*", iid) for iid in ids), "Invalid task list")
    result = []
    for iid in ids:
        path = run / iid
        require(not path.is_symlink(), "Linked task evidence")
        if iid not in predictions:
            require(not exists(path), "Task exists without a terminal record")
            result.append(iid)
        elif iid in retryable:
            result.append(iid)
    return result


def repair(run):
    """Preserve the exact original before atomically selecting one entry per ID."""
    raw, predictions, _ = inspect(run)
    if not any(len(records) > 1 for records in predictions.values()):
        return
    path = run / "predictions.jsonl"
    backup = run / ("predictions.jsonl." + sha(raw) + ".bak")
    if exists(backup):
        require(read_bytes(backup, run) == raw, "Conflicting prediction archive")
    else:
        safe_write(backup, raw)
    fd, temp = tempfile.mkstemp(prefix=".selected-", dir=run)
    try:
        with os.fdopen(fd, "wb") as stream:
            for rows in predictions.values():
                stream.write(encode(rows[-1]))
            stream.flush()
            os.fsync(stream.fileno())
        require(read_bytes(path, run) == raw, "Concurrent prediction change")
        os.replace(temp, path)
        directory = os.open(run, os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        Path(temp).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path)
    parser.add_argument("action", choices=("pending", "predictions", "validate", "offen", "praediktionen"))
    parser.add_argument("tasks", type=Path, nargs="?")
    args = parser.parse_args()
    try:
        select = args.action in ("pending", "offen")
        require(select == (args.tasks is not None), "Only pending takes a batch file")
        if select:
            for iid in pending(args.run, args.tasks):
                print(iid)
        elif args.action == "validate":
            inspect(args.run)
        else:
            historical_only(args.run)
            # run.sh holds this directory on fd 8. Standalone use must take the same lock.
            try:
                inherited = os.path.samestat(os.fstat(8), args.run.stat())
            except OSError:
                inherited = False
            directory = os.dup(8) if inherited else os.open(args.run, os.O_DIRECTORY | os.O_NOFOLLOW)
            try:
                fcntl.flock(directory, fcntl.LOCK_EX | fcntl.LOCK_NB)
                repair(args.run)
            finally:
                os.close(directory)
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
