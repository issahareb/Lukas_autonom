# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Read-only incident report and private archive for the two pinned Claw-SWE splits.

This is never an official scorer. Missing verdicts stay visible in the denominator.
The archive includes prompts and source. Keep it private and retain its digest separately.
"""
import argparse
from collections import Counter
import hashlib
import math
import os
from pathlib import Path, PurePosixPath
import re
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile, BadZipFile

from guarded_infer import MODEL, EFFORT
from sealed_patch import Problem, encode, parse, read_bytes, read_json, require, sha

HERE = Path(__file__).resolve().parent
LOCK = read_json(HERE / "upstream.lock.json")
SPLITS = {"verified": ("config/verified_mini_50.txt", 50),
          "multilingual": ("config/multilingual_300_instances.txt", 300)}
TASK_FILES = ("intent.json", "dispatch.json", "container.json", "prompt.txt", "worker.json",
              "capture.json", "git.patch", "git.patch.raw", "metadata.json", "lukas/usage.jsonl",
              "lukas/result.json", "lukas/transcript.jsonl", ".synthetic")


def selected(bench, split):
    name, expected = SPLITS[split]
    data = read_bytes(bench / name, bench)
    ids = data.decode("utf-8").splitlines()
    require(sha(data) == LOCK["sha256"][name] and len(ids) == len(set(ids)) == expected, "Wrong task list")
    return ids, data


def lines(raw):
    records = [parse(line) for line in raw.splitlines() if line.strip()]
    require(all(isinstance(record, dict) for record in records), "Unexpected JSONL row")
    return records


def ledger(raw, ids):
    indexed = {}
    for record in lines(raw):
        iid = record.get("instance_id")
        require(isinstance(iid, str) and iid in ids and iid not in indexed, "Foreign or repeated task")
        indexed[iid] = record
    return indexed


def account(receipts):
    require(bool(receipts), "No model attempts")
    totals = dict(attempts=len(receipts), unmeasured=0, unpriced=0, errors=0, incompleteCache=0,
                  input=0, output=0, cacheRead=0, cacheWrite=0)
    seen, amounts = set(), []
    for r in receipts:
        key = r.get("attemptId")
        require(isinstance(key, str) and key and key not in seen, "Duplicate or missing provider attempt")
        seen.add(key)
        require(r.get("model") == MODEL and r.get("requestedEffort") == EFFORT and
                r.get("status") in ("ok", "error"), "Attempt contract changed")
        if r["status"] == "ok" or r.get("frame") is not None:
            require(r.get("frame") == dict(model=MODEL[6:], effort=EFFORT), "Wire request missing or changed")
        require(r.get("reportedModel") in (None, MODEL[6:]), "Unexpected provider-reported model")
        totals["errors"] += int(r["status"] == "error")
        for bucket in ("input", "output", "cacheRead", "cacheWrite"):
            amount = r.get(bucket)
            require(bucket in r and (amount is None or (type(amount) is int and amount >= 0)),
                    "Invalid provider token count")
            totals[bucket] += amount or 0
        totals["unmeasured"] += int(r["input"] is None or r["output"] is None)
        totals["incompleteCache"] += int(r["cacheRead"] is None or r["cacheWrite"] is None)
        cost = r.get("costUsd")
        require("costUsd" in r and (cost is None or (type(cost) in (float, int) and math.isfinite(cost)
                and cost >= 0)), "Invalid provider cost")
        if cost is None:
            totals["unpriced"] += 1
        else:
            amounts.append(cost)
    totals["knownCostUsd"] = math.fsum(amounts)
    if not totals["unpriced"]:
        totals["costUsd"] = totals["knownCostUsd"]
    return totals


def compare_totals(observed, expected):
    require(isinstance(observed, dict) and set(observed) == set(expected), "Wrong cost receipt fields")
    for key, amount in expected.items():
        n = observed[key]
        require(type(n) in (int, float) and
                (math.isclose(n, amount, rel_tol=1e-14) if key.endswith("Usd") else n == amount),
                "Cost or token mismatch")


def grade(report, iid, output, synthetic):
    require(isinstance(report, dict) and list(report) == [iid] and isinstance(report[iid], dict),
            "Foreign or invalid evaluation")
    verdict = report[iid]
    require(bool(output.strip()) and type(verdict.get("resolved")) is bool and
            verdict.get("synthetic", False) is synthetic and
            (output.startswith(b"SYNTHETIC ONLY\n") is synthetic), "Missing log or wrong evaluation type")
    require(verdict.get("patch_successfully_applied") is True, "Missing patch application evidence")
    return "resolved" if verdict["resolved"] else "unresolved"


def empty_status(iid):
    return {"instance_id": iid, "status": "not_started", "missing": []}


def verify_work(iid, run, state, prediction, files, synthetic):
    """Compare the upstream records, durable independent capture and exact model receipts."""
    get = lambda key: parse(files[key])
    intent, dispatch, proof = get("intent.json"), get("dispatch.json"), get("capture.json")
    worker, result, meta = get("worker.json"), get("lukas/result.json"), get("metadata.json")
    require(isinstance(proof, dict) and all(isinstance(obj, dict)
            for obj in (intent, dispatch, worker, result, state, prediction, meta)), "Missing task object")
    digest = proof.pop("digest", None)
    require(digest == sha(encode(proof)) and proof.get("version") == 1, "Invalid stored collection")
    for row in (intent, dispatch, state, meta):
        require(row.get("instance_id") == iid and row.get("run_id") == run, "Wrong task or run")
    base = intent["base_commit"]
    require(proof["instance_id"] == iid and dispatch["base_commit"] == proof["base_commit"] == base
            and re.fullmatch(r"[a-f0-9]{40}", base), "Base revision mismatch")
    require(dispatch["prompt_sha256"] == sha(files["prompt.txt"]) and files["prompt.txt"].strip(), "Prompt changed")
    require(intent["synthetic"] is synthetic and (".synthetic" in files) == synthetic
            and intent["effort"] == EFFORT and result["reasoningEffort"] == EFFORT
            and intent["model"] == state["model"] == meta["model"] == prediction["model_name_or_path"] == MODEL,
            "Mixed run type, model or effort")
    require(state["state"] in ("patch_collected", "timeout", "failed") and
            all(meta.get(k) == v for k, v in state.items()), "Inconsistent state")
    require(prediction["instance_id"] == iid and prediction["model_patch"] == proof["cleaned"]
            and meta["patch_empty"] is proof["empty"] and type(proof["empty"]) is bool and
            files["git.patch"] == (b"" if proof["empty"] else proof["cleaned"].encode()),
            "Patch, prediction and collection differ")
    if proof["cleaned"] != proof["raw"]:
        require(files["git.patch.raw"] == proof["raw"].encode(), "Missing or modified raw patch")
    require(worker["exit_code"] == meta["agent"]["exit_code"] == 0 and
            worker["finish"] == result["finish"] == meta["agent"]["finish_reason"] and
            worker["success"] is meta["agent"]["success"] is (result["finish"] == "stop"), "Exit disagreement")
    transcript = [row for row in lines(files["lukas/transcript.jsonl"]) if "model" in row]
    require(transcript and all(r.get("model") == MODEL and r.get("requestedEffort") == EFFORT
                for r in transcript), "Transcript drift")
    receipts = lines(files["lukas/usage.jsonl"])
    usage = account(receipts)
    require(len(receipts) >= len(transcript) and {r["turn"] for r in receipts} == {r["runde"] for r in transcript},
            "Incomplete attempt trace")
    for reading in (meta["agent"]["usage"], result["usage"], worker["usage"]):
        compare_totals(reading, usage)
    return dict(usage=usage, finish=result["finish"], patch_sha256=sha(files["git.patch"]),
                empty=proof["empty"], git_recoveries=proof["recovered_commands"], base=base)


def inspect_task(iid, run, task, reports, state, prediction, synthetic, add):
    row = empty_status(iid)
    files = {}
    for key in TASK_FILES:
        path = task / key
        if not (path.exists() or path.is_symlink()):
            continue
        data = read_bytes(path, task.parent)
        add("tasks/" + iid + "/" + key, data)
        files[key] = data
    needed = ["intent.json", "dispatch.json", "prompt.txt", "worker.json", "capture.json",
              "git.patch", "metadata.json", "lukas/usage.jsonl", "lukas/result.json", "lukas/transcript.jsonl"]
    if not synthetic:
        needed.append("container.json")
    missing = row["missing"]
    missing.extend(k for k in needed if k not in files)
    if state is None:
        missing.append("state")
    if prediction is None:
        missing.append("prediction")
    candidate = list(reports.glob("*/" + iid + "/report.json"))
    require(len(candidate) <= 1, "Multiple grader reports")
    verdict = output = None
    if candidate:
        report = candidate[0]
        require(report.parent.parent.name == ("synthetic" if synthetic else MODEL.replace("/", "__")),
                "Foreign report model")
        verdict = read_bytes(report, reports)
        add("reports/" + iid + "/report.json", verdict)
        test_log = report.with_name("test_output.txt")
        if test_log.exists() or test_log.is_symlink():
            output = read_bytes(test_log, reports)
            add("reports/" + iid + "/test_output.txt", output)
    if not missing:
        row.update(verify_work(iid, run, state, prediction, files, synthetic))
        if row["empty"]:
            require(not verdict or parse(verdict)[iid]["resolved"] is False, "Empty patch given credit")
            row["status"] = "empty_patch"
        elif not verdict or not output:
            row["status"] = "awaiting_grade"
        else:
            row["status"] = grade(parse(verdict), iid, output, synthetic)
        if row["finish"] in ("timeout", "access_blocked", "billing_blocked", "patch_error",
                             "evidence_error", "model_error", "process_error"):
            row["incident"] = row["finish"]
    elif files or state or prediction or verdict:
        row["status"] = "incomplete"
    if not verdict:
        missing.append("report.json")
    if not output:
        missing.append("test_output.txt")
    return row


def audit(bench, work, run, split, synthetic, add):
    require(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*", run), "Bad run id")
    require((run == "synthetic-pilot") is synthetic, "Use --synthetic only for the rehearsal")
    ids, data = selected(bench, split)
    add("instances.txt", data)
    add("upstream.lock.json", encode(LOCK))
    root = bench / "artifacts" / run
    reports = work / "logs/run_evaluation" / run
    for start, path in ((bench, root), (work, reports)):
        require(path.resolve().is_relative_to(start.resolve()) and not path.is_symlink(), "Invalid run path")
    ledgers = []
    issues = []
    for key in ("state.jsonl", "predictions.jsonl"):
        source = root / key
        if not source.exists() and not source.is_symlink():
            ledgers.append({})
            continue
        content = read_bytes(source, bench)
        add(key, content)
        try:
            ledgers.append(ledger(content, ids))
        except Problem:
            issues.append("invalid_" + key)
            ledgers.append({})
    if root.is_dir():
        require(all(p.name in ids for p in root.iterdir() if p.is_dir()), "Foreign instance directory")
    for p in reports.glob("*/*/report.json"):
        require(p.parent.name in ids, "Foreign report")
    if (root / "contract.json").is_file():
        add("contract.json", read_bytes(root / "contract.json", bench))
    elif not synthetic:
        issues.append("missing_contract")
    tasks = []
    for iid in ids:
        try:
            row = inspect_task(iid, run, root / iid, reports, ledgers[0].get(iid), ledgers[1].get(iid), synthetic, add)
        except (Problem, KeyError, TypeError, UnicodeError, AttributeError, IndexError, OverflowError) as error:
            row = dict(instance_id=iid, status="invalid_evidence",
                       incident=str(error) if isinstance(error, Problem) else "malformed record")
        tasks.append(row)
    summary = dict(Counter(row["status"] for row in tasks))
    finished = summary.get("resolved", 0) + summary.get("unresolved", 0)
    all_costs = [r["usage"] for r in tasks if "usage" in r]
    result = dict(version=2, purpose="synthetic" if synthetic else "private_run_diagnostics",
                  run=run, split=split, expected=len(ids), graded=finished, status=summary, issues=issues,
                  complete=not issues and finished == len(ids) and all("incident" not in row for row in tasks),
                  knownCostUsd=math.fsum(item["knownCostUsd"] for item in all_costs),
                  costComplete=len(all_costs) == len(ids) and not any(u["unpriced"] for u in all_costs),
                  unpricedAttempts=sum(item["unpriced"] for item in all_costs),
                  recoveredCommands=sum(row.get("git_recoveries", 0) for row in tasks), tasks=tasks)
    return result


def digest_file(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def check_archive(dest, expected_digest):
    require(dest.is_file() and not dest.is_symlink() and digest_file(dest) == expected_digest,
            "Archive changed")
    with ZipFile(dest) as bundle:
        names = bundle.namelist()
        require("pilot.json" in names and len(names) == len(set(names)), "Duplicate or missing archive file")
        manifest = parse(bundle.read("pilot.json"))
        require(isinstance(manifest, dict) and manifest.get("version") == 2 and
                isinstance(manifest.get("files"), dict), "Missing pilot inventory")
        require(set(names) - {"pilot.json"} == set(manifest["files"]), "Inventory differs from archive")
        for key, digest in manifest["files"].items():
            name = PurePosixPath(key)
            require(not name.is_absolute() and ".." not in name.parts and str(name) == key and
                    "\\" not in key and ":" not in key and key not in ("", "."), "Unsafe archive path")
            value = hashlib.sha256()
            with bundle.open(key) as content:
                while chunk := content.read(1024 * 1024):
                    value.update(chunk)
            require(value.hexdigest() == digest, "Changed evidence file")
        return manifest


def snapshot(dest, bench, work, run, split, synthetic):
    """Build and re-open a new immutable archive, even for an interrupted pilot."""
    require(not dest.exists() and not dest.is_symlink(), "Choose a new private archive name")
    fd, temporary = tempfile.mkstemp(prefix=".snapshot-", dir=dest.parent)
    stage = Path(temporary)
    try:
        hashes = {}
        with os.fdopen(fd, "wb") as stream:
            with ZipFile(stream, "w", compression=ZIP_DEFLATED) as bundle:
                def add(key, body):
                    require(key not in hashes, "Repeated archive key")
                    hashes[key] = sha(body)
                    bundle.writestr(key, body)
                manifest = audit(bench, work, run, split, synthetic, add)
                manifest["files"] = hashes
                bundle.writestr("pilot.json", encode(manifest))
            stream.flush()
            os.fsync(stream.fileno())
        digest = digest_file(stage)
        require(check_archive(stage, digest) == manifest, "Snapshot validation failed")
        os.link(stage, dest)
    finally:
        stage.unlink(missing_ok=True)
    directory = os.open(dest.parent, os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)
    return manifest, digest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    verify = commands.add_parser("verify")
    verify.add_argument("archive", type=Path)
    verify.add_argument("digest")
    for mode in ("status", "snapshot"):
        command = commands.add_parser(mode)
        command.add_argument("run")
        command.add_argument("--bench", type=Path, required=True)
        command.add_argument("--work", type=Path, required=True)
        command.add_argument("--split", choices=SPLITS, default="verified")
        command.add_argument("--synthetic", action="store_true")
        if mode == "snapshot":
            command.add_argument("--output", type=Path, required=True)
    opts = parser.parse_args()
    os.umask(0o077)
    try:
        if opts.action == "verify":
            result = check_archive(opts.archive, opts.digest)
        elif opts.action == "snapshot":
            result, digest = snapshot(opts.output, opts.bench, opts.work, opts.run, opts.split, opts.synthetic)
            print("Archive SHA-256", digest)
        else:
            result = audit(opts.bench, opts.work, opts.run, opts.split, opts.synthetic, lambda *_: None)
        print(encode({k: v for k, v in result.items() if k not in ("tasks", "files")}).decode().strip())
        for row in result["tasks"]:
            if row["status"] not in ("resolved", "unresolved") or row.get("incident"):
                print(row["instance_id"], row["status"], row.get("incident", ""), ", ".join(row.get("missing", [])))
        if not result["complete"] or not result["costComplete"]:
            raise SystemExit(1)
    except (OSError, ValueError, TypeError, KeyError, BadZipFile) as error:
        parser.error(str(error) if isinstance(error, Problem) else "Cannot read or verify the selected evidence")


if __name__ == "__main__":
    main()
