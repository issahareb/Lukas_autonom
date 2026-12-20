# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Pack one private, complete Claw-SWE-Bench pass. Never upload anything."""
import argparse
import hashlib
import json
import os
import re
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


def unique_json(raw):
    def checked(pairs):
        obj = dict(pairs)
        if len(obj) != len(pairs):
            raise ValueError("Duplicate JSON key")
        return obj
    return json.loads(raw, object_pairs_hook=checked)


def valid_name(value):
    return re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*", value)


def read_under(root, path):
    if not path.resolve().is_relative_to(root.resolve()) or path.is_symlink() or not path.is_file():
        raise ValueError(f"Missing or unsafe evidence file: {path.name}")
    return path.read_bytes()


def collect(run, instances, bench, work, dest, effort):
    selected = instances.read_bytes()
    ids = [line.strip() for line in selected.decode("utf-8").splitlines() if line.strip()]
    if (not valid_name(run) or not ids or not all(map(valid_name, ids)) or len(ids) != len(set(ids))):
        raise ValueError("Invalid run ID or task list")
    artifacts = bench / "artifacts" / run
    reports = work / "logs/run_evaluation" / run
    if not artifacts.resolve().is_relative_to(bench.resolve()) or not reports.resolve().is_relative_to(work.resolve()):
        raise ValueError("Run directory outside the requested roots")
    state = read_under(artifacts, artifacts / "state.jsonl")
    predictions = read_under(artifacts, artifacts / "predictions.jsonl")

    def index(data):
        rows = [unique_json(line) for line in data.splitlines() if line.strip()]
        by_id = {row["instance_id"]: row for row in rows}
        if len(rows) != len(ids) or set(by_id) != set(ids):
            raise ValueError("Expected exactly one attempt and prediction per selected task")
        return by_id

    attempts, patches = index(state), index(predictions)
    files, solved, models = {}, 0, set()
    # This file may contain private prompts and source. Create it exclusively
    # with owner-only permissions. Remove a partial archive on failure.
    fd = os.open(dest, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    try:
        with os.fdopen(fd, "wb") as stream, ZipFile(stream, "w", compression=ZIP_DEFLATED) as bundle:
            def add(name, data):
                files[name] = hashlib.sha256(data).hexdigest()
                bundle.writestr(name, data)
            add("instances.txt", selected)
            add("state.jsonl", state)
            add("predictions.jsonl", predictions)
            for iid in ids:
                matches = list(reports.glob(f"*/{iid}/report.json"))
                if len(matches) != 1:
                    raise ValueError(f"{iid}: expected one official report")
                report = read_under(reports, matches[0])
                verdict = unique_json(report)[iid]
                if verdict.get("synthetic", False) is not False or (artifacts / iid / ".synthetic").exists():
                    raise ValueError(f"{iid}: cannot package a rehearsal as real evidence")
                if type(verdict.get("resolved")) is not bool:
                    raise ValueError(f"{iid}: invalid verdict")
                patch = read_under(artifacts, artifacts / iid / "git.patch")
                if verdict["resolved"] and (not patch.strip() or verdict.get("patch_successfully_applied") is False):
                    raise ValueError(f"{iid}: solved task lacks an applied patch")
                if patches[iid]["model_patch"].encode() != patch:
                    raise ValueError(f"{iid}: prediction differs from collected patch")
                if attempts[iid]["state"] not in ("patch_collected", "timeout", "failed", "eval_done"):
                    raise ValueError(f"{iid}: attempt has no final state")
                if attempts[iid].get("patch_empty") is not (not patch.strip()):
                    raise ValueError(f"{iid}: inconsistent patch status")
                model = attempts[iid]["model"]
                if not model or model != patches[iid]["model_name_or_path"] or attempts[iid]["run_id"] != run:
                    raise ValueError(f"{iid}: inconsistent run or model")
                models.add(model)
                result = read_under(artifacts, artifacts / iid / "lukas/result.json")
                transcript = read_under(artifacts, artifacts / iid / "lukas/transcript.jsonl")
                if unique_json(result).get("reasoningEffort") != effort or not transcript.strip():
                    raise ValueError(f"{iid}: unexpected reasoning effort or missing transcript")
                routes = set()
                for line in transcript.splitlines():
                    if not line.strip():
                        continue
                    event = unique_json(line)
                    if not isinstance(event, dict):
                        raise ValueError(f"{iid}: invalid transcript")
                    if "model" in event:
                        routes.add(event["model"])
                        if effort != "adaptive" and event.get("requestedEffort") != effort:
                            raise ValueError(f"{iid}: inconsistent reasoning request")
                # The adapter expands a bare model name to local:<name>.
                if routes != {model if ":" in model else "local:" + model}:
                    raise ValueError(f"{iid}: missing or inconsistent API route")
                solved += int(verdict["resolved"])
                for name, data in [("report.json", report), ("git.patch", patch),
                                   ("result.json", result), ("transcript.jsonl", transcript)]:
                    add(f"tasks/{iid}/{name}", data)
            if len(models) != 1:
                raise ValueError("A comparison pass must use one model")
            manifest = dict(version=1, run=run, tasks=len(ids), solved=solved,
                            model=models.pop(), requestedEffort=effort, sha256=files)
            bundle.writestr("manifest.json", json.dumps(manifest, indent=2, sort_keys=True) + "\n")
    except BaseException:
        dest.unlink(missing_ok=True)
        raise
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run")
    parser.add_argument("instances", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--effort", default="xhigh", choices=["low", "medium", "high", "xhigh", "adaptive"])
    parser.add_argument("--bench", type=Path, default=os.getenv("CLAW_BENCH"))
    parser.add_argument("--work", type=Path, default=os.getenv("SWEBENCH_WORK_DIR"))
    args = parser.parse_args()
    root = Path(os.getenv("CLAW_ROOT") or Path.home() / "bench")
    bench = args.bench or root / "claw-swe-bench"
    work = args.work or (root if os.getenv("CLAW_ROOT") else bench.resolve().parent) / "work"
    try:
        result = collect(args.run, args.instances, bench, work, args.destination, args.effort)
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        parser.error(str(error))
    print(f"Private archive created. {result['solved']}/{result['tasks']} resolved. Review and redact before sharing.")


if __name__ == "__main__":
    main()
