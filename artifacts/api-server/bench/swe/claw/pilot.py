# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Read-only incident report and private archive for the two pinned Claw-SWE splits.

This is never an official scorer. Missing verdicts stay visible in the denominator.
The archive includes prompts and source. Keep it private and retain its digest separately.
"""
import argparse
from collections import Counter
import fcntl
import hashlib
import math
import os
from pathlib import Path, PurePosixPath
import re
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile, BadZipFile

from costs import summarize
from official_report import verdict as reported_verdict
from first_pass import INPUTS, submission, verification
from guarded_infer import MODEL, EFFORT
import run_receipts
from sealed_patch import Problem, encode, parse, read_bytes, read_json, require, sha

HERE = Path(__file__).resolve().parent
LOCK = read_json(HERE / "upstream.lock.json")
SPLITS = {"verified": ("config/verified_mini_50.txt", 50),
          "multilingual": ("config/multilingual_300_instances.txt", 300)}
INCIDENTS = ("timeout", "access_blocked", "billing_blocked", "patch_error",
             "evidence_error", "model_error", "process_error", "invalid_result")
TASK_FILES = ("intent.json", "dispatch.json", "container.json", "grading.json", "prompt.txt", "worker.json",
              "capture.json", "git.patch", "git.patch.raw", "metadata.json", "lukas/usage.jsonl",
              "lukas/result.json", "lukas/transcript.jsonl", "submission.json", ".synthetic")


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
    outcome, _, _ = reported_verdict(report, iid, synthetic)
    require(bool(output.strip()) and (output.startswith(b"SYNTHETIC ONLY\n") is synthetic),
            "Missing log or wrong evaluation type")
    require(report[iid].get("patch_successfully_applied") is True, "Missing patch application evidence")
    return outcome


def empty_status(iid):
    return {"instance_id": iid, "status": "not_started", "missing": []}


def verify_worker_usage(files, worker, result, agent=None):
    transcript = [row for row in lines(files["lukas/transcript.jsonl"]) if "model" in row]
    require(transcript and all(r.get("model") == MODEL and r.get("requestedEffort") == EFFORT
                for r in transcript), "Transcript drift")
    receipts = lines(files["lukas/usage.jsonl"])
    usage = account(receipts)
    require(len(receipts) >= len(transcript) and {r["turn"] for r in receipts} == {r["runde"] for r in transcript},
            "Incomplete attempt trace")
    if agent is not None:
        compare_totals(agent["usage"], usage)
    for reading in (result["usage"], worker["usage"]):
        compare_totals(reading, usage)
    return usage


def verify_work(iid, run, state, prediction, files, synthetic, submission_record=None):
    """Compare the upstream records, durable independent capture and exact model receipts."""
    get = lambda key: parse(files[key])
    intent, dispatch, proof = get("intent.json"), get("dispatch.json"), get("capture.json")
    worker, result, meta = get("worker.json"), get("lukas/result.json"), None
    if "metadata.json" in files:
        meta = get("metadata.json")
    bound = submission_record is not None
    original = state if state is not None else meta
    if bound:
        prediction = submission_record["prediction"]
    require(isinstance(proof, dict) and all(isinstance(obj, dict)
            for obj in (intent, dispatch, worker, result, prediction)), "Missing task object")
    require(bound or (state is not None and meta is not None), "Missing upstream records")
    digest = proof.pop("digest", None)
    require(digest == sha(encode(proof)) and proof.get("version") == 1, "Invalid stored collection")
    for record in (intent, dispatch, state, meta):
        if record is not None:
            require(record.get("instance_id") == iid and record.get("run_id") == run, "Wrong task or run")
    base = intent["base_commit"]
    require(proof["instance_id"] == iid and dispatch["base_commit"] == proof["base_commit"] == base
            and re.fullmatch(r"[a-f0-9]{40}", base), "Base revision mismatch")
    require(dispatch["prompt_sha256"] == sha(files["prompt.txt"]) and files["prompt.txt"].strip(), "Prompt changed")
    require(intent["synthetic"] is synthetic and (".synthetic" in files) == synthetic
            and intent["effort"] == EFFORT and result["reasoningEffort"] == EFFORT
            and intent["model"] == prediction["model_name_or_path"] == MODEL
            and all(record["model"] == MODEL for record in (state, meta) if record is not None),
            "Mixed run type, model or effort")
    if not bound:
        require(state["state"] in ("patch_collected", "timeout", "failed") and
                all(meta.get(k) == v for k, v in state.items()) and meta["patch_empty"] is proof["empty"],
                "Inconsistent state")
    require(prediction["instance_id"] == iid and prediction["model_patch"] == proof["cleaned"]
            and type(proof["empty"]) is bool and files["git.patch"] == (b"" if proof["empty"] else proof["cleaned"].encode()),
            "Patch, prediction and collection differ")
    if proof["cleaned"] != proof["raw"] and (not bound or "git.patch.raw" in files):
        require(files["git.patch.raw"] == proof["raw"].encode(), "Missing or modified raw patch")
    require(type(worker["exit_code"]) is int and worker["exit_code"] == 0 and
            worker["finish"] == result["finish"] and
            worker["success"] is (result["finish"] == "stop"), "Exit disagreement")
    agent = meta.get("agent") if meta else None
    if agent is not None:
        require(type(agent["exit_code"]) is int and agent["exit_code"] == worker["exit_code"] and
                agent["finish_reason"] == worker["finish"] and agent["success"] is worker["success"],
                "Agent record changed")
    else:
        require(bound and (original is None or original["state"] in ("running", "failed")
                           or meta is None), "Missing agent record")
    usage = verify_worker_usage(files, worker, result, agent)
    return dict(usage=usage, finish=result["finish"], patch_sha256=sha(files["git.patch"]),
                empty=proof["empty"], git_recoveries=proof["recovered_commands"], base=base,
                **({"idle_collection": True} if proof.get("idle_collection") is True else {}))


def confirm_grade_inputs(iid, plan, files, reports):
    task = plan["tasks"][iid]
    intent = parse(files["intent.json"])
    require(task["instance_id"] == iid and task["base_commit"] == intent["base_commit"] and
            task["image_id"] == intent["image"] and task["grader"] == LOCK["graderHarnessTree"] and
            re.fullmatch(r"[a-f0-9]{64}", parse(files["container.json"])["id"]),
            "Run plan, revision, container or grader changed")
    expected = dict(task, split=plan["split"], patch_sha256=sha(files["git.patch"]))
    require(parse(files["grading.json"]) == expected and reports["patch.diff"] == files["git.patch"] and
            sha(reports["eval.sh"]) == task["script_sha256"], "Graded patch or script changed")
    if task.get("evidence_version") == 2:
        require(reports["verified.json"] == encode(verification(expected, reports)), "Grader receipt changed")
    if "recovery.json" in reports:
        require(parse(reports["recovery.json"]) == dict(operation="parse_existing_output", instance_id=iid,
                output_sha256=sha(reports["test_output.txt"]), report_sha256=sha(reports["report.json"]),
                patch_sha256=expected["patch_sha256"], script_sha256=expected["script_sha256"]),
                "Recovered grading evidence changed")


def inspect_task(iid, run, task, reports, state, prediction, synthetic, add, plan=None):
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
    receipt = None
    attempted = not synthetic and plan is not None and plan["tasks"][iid].get("evidence_version") == 2
    if attempted and "submission.json" in files:
        task_contract = dict(plan["tasks"][iid], split=plan["split"])
        receipt = submission(iid, run, task_contract, files, state, prediction)
        require(files["submission.json"] == encode(receipt), "First submission evidence changed")
        if receipt["missing_or_unfinished"]:
            row["recovered"] = receipt["missing_or_unfinished"]
        # Provide the parser with the sealed bytes in memory. Keep the upstream files unchanged.
        if "git.patch" not in files:
            files["git.patch"] = (b"" if parse(files["capture.json"])["empty"]
                                  else receipt["prediction"]["model_patch"].encode())
    missing = row["missing"]
    if receipt is None:
        missing.extend(k for k in needed if k not in files)
        if state is None:
            missing.append("state")
        if prediction is None:
            missing.append("prediction")
        if attempted:
            missing.append("submission.json")
    else:
        missing.extend(k for k in INPUTS if k not in files)
    candidates = list(reports.glob("*/" + iid))
    require(len(candidates) <= 1, "Multiple grading attempts")
    graded = {}
    if candidates:
        directory = candidates[0]
        require(directory.parent.name == ("synthetic" if synthetic else MODEL.replace("/", "__"))
                and directory.is_dir() and not directory.is_symlink(), "Foreign report model")
        for key in ("report.json", "test_output.txt", "eval.sh", "patch.diff", "recovery.json", "verified.json", "run_instance.log"):
            source = directory / key
            if source.exists() or source.is_symlink():
                graded[key] = read_bytes(source, reports)
                add("reports/" + iid + "/" + key, graded[key])
    verdict, output = graded.get("report.json"), graded.get("test_output.txt")
    if not missing:
        row.update(verify_work(iid, run, state, prediction, files, synthetic, receipt))
        if row["empty"]:
            worker = parse(files["worker.json"])
            require(worker["success"] is True and worker["finish"] == "stop" and worker["timeout"] is False
                    and type(worker["exit_code"]) is int, "Unreliable empty patch")
            require(not verdict or parse(verdict)[iid]["resolved"] is False, "Empty patch given credit")
            row["status"] = "empty_patch"
        elif not verdict or not output:
            row["status"] = "awaiting_grade"
        else:
            if not synthetic:
                require(plan is not None, "Missing contract")
                confirm_grade_inputs(iid, plan, files, graded)
            row["status"] = grade(parse(verdict), iid, output, synthetic)
        if row["finish"] in INCIDENTS:
            row["incident"] = row["finish"]
    elif files or state or prediction or graded:
        row["status"] = "incomplete"
        if files.get("lukas/usage.jsonl"):
            row["usage"] = account(lines(files["lukas/usage.jsonl"]))
        if "worker.json" in files:
            worker = parse(files["worker.json"])
            if worker.get("finish") in INCIDENTS:
                row["incident"] = worker["finish"]
            if "usage" in row:
                compare_totals(worker["usage"], row["usage"])
    if row["status"] == "empty_patch":
        require(not graded and "grading.json" not in files, "Unexpected grading attempt for empty patch")
        return row
    if not verdict:
        missing.append("report.json")
    if not output:
        missing.append("test_output.txt")
    return row


def cost_summary(records, expected, resolved, complete, synthetic):
    # Rehearsals check the accounting code but never imply actual dollars spent.
    return summarize(records, expected, resolved, complete and not synthetic,
                     comparable=complete and not synthetic)


def audit(bench, work, run, split, synthetic, add, plan_sha256=None):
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
    plan = None
    unmatched = set()
    specs = work / (".frozen-" + run)
    if (root / "contract.json").is_file():
        raw = read_bytes(root / "contract.json", bench)
        add("contract.json", raw)
        if not plan_sha256:
            issues.append("missing_plan_digest")
        else:
            require(sha(raw) == plan_sha256, "Frozen plan digest mismatch")
        plan = parse(raw)
        require(not synthetic and plan["run"] == run and plan["split"] == split and plan["ids"] == ids
                and plan["model"] == MODEL and plan["effort"] == EFFORT and plan["upstream"] == LOCK["commit"]
                and set(plan["tasks"]) == set(ids), "Wrong experiment plan")
        if "preparation" in plan:
            stamp = sha(raw)
            try:
                run_receipts.check_plan(specs, stamp, add)
            except (OSError, Problem):
                issues.append("invalid_grader_binding")
            for iid in ids:
                try:
                    run_receipts.check_task(specs, stamp, root / iid, add)
                except (OSError, Problem):
                    unmatched.add(iid)
        for iid in ids:
            spec = specs / (iid + ".json")
            if spec.is_file():
                data = read_bytes(spec, work)
                require(sha(data) == plan["tasks"][iid]["spec_sha256"], "Grading specification changed")
                add("specs/" + iid + ".json", data)
            else:
                issues.append("missing_spec_" + iid)
    elif not synthetic:
        issues.append("missing_contract")
        if not specs.is_symlink():
            for iid in ids:
                if any(run_receipts.exists(run_receipts.witness(specs, iid, phase)) for phase in run_receipts.PHASES):
                    unmatched.add(iid)
    issues.extend("unmatched_attempt_" + iid for iid in sorted(unmatched))
    tasks = []
    for iid in ids:
        try:
            row = inspect_task(iid, run, root / iid, reports, ledgers[0].get(iid), ledgers[1].get(iid), synthetic, add, plan)
        except (Problem, KeyError, TypeError, UnicodeError, AttributeError, IndexError, OverflowError) as error:
            row = dict(instance_id=iid, status="invalid_evidence",
                       incident=str(error) if isinstance(error, Problem) else "malformed record")
        if iid in unmatched:
            row.update(status="invalid_evidence", incident="unmatched_attempt")
        tasks.append(row)
    summary = dict(Counter(row["status"] for row in tasks))
    finished = summary.get("resolved", 0) + summary.get("unresolved", 0)
    accounted = finished + summary.get("empty_patch", 0)
    all_costs = [r["usage"] for r in tasks if "usage" in r]
    complete = not issues and accounted == len(ids) and all("incident" not in row for row in tasks)
    costs = cost_summary(all_costs, len(ids), summary.get("resolved", 0), complete, synthetic)
    result = dict(version=2, purpose="synthetic" if synthetic else "private_run_diagnostics",
                  run=run, split=split, expected=len(ids), graded=finished, accounted=accounted, status=summary, issues=issues,
                  recoveredSubmissions=sum("recovered" in row for row in tasks),
                  complete=complete, **costs,
                  costComplete=complete and len(all_costs) == len(ids) and not any(u["unpriced"] or u["unmeasured"] for u in all_costs),
                  incompleteCacheAttempts=sum(item["incompleteCache"] for item in all_costs),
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


def snapshot(dest, bench, work, run, split, synthetic, plan_sha256=None):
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
                manifest = audit(bench, work, run, split, synthetic, add, plan_sha256)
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


def compare_restored(archive, digest, bench, work, run, split, synthetic, plan_sha256):
    """Compare every captured byte to a separately retained, current snapshot while writers are stopped."""
    try:
        retained = check_archive(archive, digest)
    except BadZipFile as error:
        raise Problem("Damaged snapshot") from error
    require(retained.get("run") == run and retained.get("split") == split and
            retained.get("purpose") == ("synthetic" if synthetic else "private_run_diagnostics"),
            "Snapshot is for a different run")
    hashes = {}

    def record(name, data):
        require(name not in hashes, "Repeated evidence file")
        hashes[name] = sha(data)

    restored = audit(bench, work, run, split, synthetic, record, plan_sha256)
    require(not restored["issues"] and not any(row["status"] == "invalid_evidence" for row in restored["tasks"]),
            "Restored evidence has unresolved integrity issues")
    restored["files"] = hashes
    require(encode(restored) == encode(retained), "Restored evidence differs from the independent snapshot")
    return restored


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    verify = commands.add_parser("verify")
    verify.add_argument("archive", type=Path)
    verify.add_argument("digest")
    for mode in ("status", "snapshot", "check-restore"):
        command = commands.add_parser(mode)
        command.add_argument("run")
        command.add_argument("--bench", type=Path, required=True)
        command.add_argument("--work", type=Path, required=True)
        command.add_argument("--split", choices=SPLITS, default="verified")
        command.add_argument("--synthetic", action="store_true")
        command.add_argument("--plan-sha256")
        if mode == "snapshot":
            command.add_argument("--output", type=Path, required=True)
        if mode == "check-restore":
            command.add_argument("--archive", type=Path, required=True)
            command.add_argument("--digest", required=True)
    opts = parser.parse_args()
    os.umask(0o077)
    try:
        if opts.action == "verify":
            result = check_archive(opts.archive, opts.digest)
        elif opts.action == "check-restore":
            require(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*", opts.run), "Invalid run identifier")
            directory = os.open(opts.bench / "artifacts" / opts.run, os.O_DIRECTORY | os.O_NOFOLLOW)
            try:
                fcntl.flock(directory, fcntl.LOCK_EX | fcntl.LOCK_NB)
                result = compare_restored(opts.archive, opts.digest, opts.bench, opts.work, opts.run,
                                          opts.split, opts.synthetic, opts.plan_sha256)
            finally:
                os.close(directory)
            print("Snapshot matches", len(result["files"]), "files. Comparison only.")
            return
        elif opts.action == "snapshot":
            result, digest = snapshot(opts.output, opts.bench, opts.work, opts.run, opts.split, opts.synthetic, opts.plan_sha256)
            print("Archive SHA-256", digest)
        else:
            result = audit(opts.bench, opts.work, opts.run, opts.split, opts.synthetic, lambda *_: None, opts.plan_sha256)
        print(encode({k: v for k, v in result.items() if k not in ("tasks", "files")}).decode().strip())
        for row in result["tasks"]:
            if row.get("recovered"):
                print(row["instance_id"], "sealed capture used for", ", ".join(row["recovered"]))
            if row["status"] not in ("resolved", "unresolved") or row.get("incident"):
                print(row["instance_id"], row["status"], row.get("incident", ""), ", ".join(row.get("missing", [])))
        if not result["complete"] or not result["costComplete"]:
            raise SystemExit(1)
    except (OSError, ValueError, TypeError, KeyError, BadZipFile) as error:
        parser.error(str(error) if isinstance(error, Problem) else "Cannot read or verify the selected evidence")


if __name__ == "__main__":
    main()
