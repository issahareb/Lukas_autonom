# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Small public synthetic regression suite. No official benchmark tasks or judges."""
import csv
import fcntl
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from pilot import execute, run_identity
from stage import fingerprint
from prepare import write_checkpoint

# Requested artifact, user instruction, expected parsed content, optional source.
CASES = {
    "plain": ("note.txt", "Save exactly the text Blue sky in note.txt.", "Blue sky", None),
    "unicode": ("out/info.txt", "Schreibe nur den Satz „Grüße aus Köln.“ in out/info.txt.", "Grüße aus Köln.", None),
    "object": ("order.json", "Save an object in order.json with item equal to pencil and quantity equal to the number 7. Use just those two keys.", {"item":"pencil","quantity":7}, None),
    "array": ("values.json", "Speichere die Zahlen 4, 9 und 16 als JSON-Array in values.json.", [4,9,16], None),
    "table": ("prices.csv", "Create prices.csv with header product,price and rows tea at 5 and rice at 8 in that order. Use comma separated values.", [["product","price"],["tea","5"],["rice","8"]], None),
    "quoted": ("teams.csv", "Write teams.csv with columns id and team. One row, id 4, team name North, East (comma is part of the name).", [["id","team"],["4","North, East"]], None),
    "lines": ("events.jsonl", "Write two JSON objects to events.jsonl, one per line. Each has only the key id, first 10 then 11, both numbers.", [{"id":10},{"id":11}], None),
    "copy": ("copy.txt", "Read source.txt and save an exact copy to copy.txt. Keep source.txt unchanged.", "Cedar 47", "Cedar 47"),
    "compute": ("total.txt", "Add the numbers in source.txt. Write only their sum to total.txt. Do not edit the source.", "23", "6\n15\n2\n"),
    "update": ("result.json", "Read source.txt as JSON. Set active to true, keep all other fields unchanged and save the result to result.json.", {"city":"Lima","active":True}, '{"city":"Lima","active":false}'),
}


def unique_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate key")
    return result


def compare(path, expected, *, exact=False):
    if not path.is_file():
        return "missing"
    try:
        raw = path.read_bytes()
        if exact:
            return "pass" if raw == expected.encode("utf-8") else "content"
        text = raw.decode("utf-8")
        if path.suffix == ".csv":
            with path.open(newline="", encoding="utf-8") as file:
                actual = list(csv.reader(file, strict=True))
        elif path.suffix == ".json":
            actual = json.loads(text, object_pairs_hook=unique_object)
        elif path.suffix == ".jsonl":
            actual = [json.loads(line, object_pairs_hook=unique_object) for line in text.removesuffix("\n").split("\n")]
        else:
            actual = text.removesuffix("\n")
        return "pass" if json.dumps(actual, sort_keys=True) == json.dumps(expected, sort_keys=True) else "content"
    except (ValueError, csv.Error, RecursionError):
        return "format"


def evaluate(case):
    name, prompt, expected, source = case
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        files = root / "files"
        files.mkdir()
        (root / "prompt.txt").write_text(prompt)
        if source is not None:
            (files / "source.txt").write_text(source)
        trace = execute(root, 90)
        outcome = compare(files / name, expected, exact=source is not None and source == expected)
        original = files / "source.txt"
        if source is not None and (not original.is_file() or original.read_bytes() != source.encode("utf-8")):
            outcome = "source_changed"
        calls = [c for r in trace["rounds"] for c in r["calls"]]
        usage = [r.get("usage") for r in trace["rounds"]]
        tokens = sum(u["rein"] + u["raus"] for u in usage) if all(u and u.get("measured") for u in usage) else None
        return dict(outcome=outcome, rounds=len(usage), tokens=tokens, ms=trace["ms"],
                    tools=[c["name"] if c["name"] in ("read_file", "list_dir", "write_file", "write_data", "copy_file", "write_calendar")
                           else "unknown" for c in calls],
                    calls=len(calls), errors=sum(c["failed"] for c in calls))


def pending(state, cases):
    # A corrupt outcome must never count as completed. Retries are reserved
    # for broken infrastructure, never for a failed answer or wrong artifact.
    results = state["cases"]
    if not isinstance(results, dict) or set(results) - set(cases):
        raise ValueError("Unexpected evaluation cases")
    for result in results.values():
        if not isinstance(result, dict) or result.get("outcome") not in (
            "pass", "missing", "content", "source_changed", "format", "infrastructure",
        ):
            raise ValueError("Invalid checkpoint")
    return [k for k in cases if k not in results or results[k]["outcome"] == "infrastructure"]


def run(out):
    os.umask(0o077)
    out.mkdir(mode=0o700, parents=True, exist_ok=True)
    if out.is_symlink() or out.stat().st_uid != os.getuid() or out.stat().st_mode & 0o077:
        raise ValueError("Require private output directory")
    with (out / ".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        identity = run_identity()
        report = out / "files.json"
        keyset = fingerprint(CASES)
        state = (json.loads(report.read_text()) if report.exists()
                 else dict(run=identity, suite=keyset, cases={}, interruptions={}))
        if identity != state["run"] or state.get("suite") != keyset:
            raise RuntimeError("Run configuration changed")
        for key in pending(state, CASES):
            case = CASES[key]
            if run_identity() != identity:
                raise RuntimeError("Runtime changed")
            try:
                result = evaluate(case)
            except (subprocess.SubprocessError, OSError, RuntimeError) as err:
                result = dict(outcome="infrastructure", error=type(err).__name__)
                counts = state["interruptions"].setdefault(key, {})
                kind = result["error"]
                counts[kind] = counts.get(kind, 0) + 1
            if run_identity() != identity:
                raise RuntimeError("Runtime changed")
            state["cases"][key] = result
            write_checkpoint(report, state)
            print(key, result["outcome"], flush=True)
        if pending(state, CASES):
            return 2
        return int(any(r["outcome"] != "pass" for r in state["cases"].values()))


if __name__ == "__main__":
    sys.exit(run(Path(sys.argv[1])))
