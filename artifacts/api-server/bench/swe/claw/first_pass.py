# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Bind the first captured patch to its worker evidence, without rewriting the upstream ledger."""
import re

from guarded_infer import MODEL
from sealed_patch import encode, parse, read_bytes, require, safe_write, sha

INPUTS = ("intent.json", "dispatch.json", "container.json", "prompt.txt", "worker.json",
          "capture.json", "lukas/usage.jsonl", "lukas/result.json", "lukas/transcript.jsonl")
OPTIONAL = ("git.patch", "git.patch.raw", "metadata.json")


def submission(iid, run, task, files, state, prediction):
    """The cleaned diff is already durable when the upstream state write starts.

    If the orchestrator died between those writes, retain the exact diff, the
    original upstream state (including an unfinished one), and an explicit list
    of what was missing. Do not construct replacement metadata or timestamps.
    """
    proof = parse(files["capture.json"])
    digest = proof.pop("digest")
    require(proof["version"] == 1 and digest == sha(encode(proof)) and
            proof["instance_id"] == task["instance_id"] == iid and proof["base_commit"] == task["base_commit"]
            and type(proof["empty"]) is bool, "Invalid captured submission")
    patch = b"" if proof["empty"] else proof["cleaned"].encode()
    original = {"instance_id":iid, "model_name_or_path":MODEL, "model_patch":proof["cleaned"]}
    require(prediction is None or prediction == original, "Conflicting first prediction")
    require(files.get("git.patch", patch) == patch and
            files.get("git.patch.raw", proof["raw"].encode()) == proof["raw"].encode(),
            "Changed upstream patch")
    require(sha(files["prompt.txt"]) == task["rendered_sha256"], "Unexpected rendered task")
    require(re.fullmatch(r"[a-f0-9]{64}", parse(files["container.json"])["id"]) and
            parse(files["intent.json"])["image"] == task["image_id"], "Changed task image")
    incomplete = []
    for label, item in (("prediction", prediction), ("state", state), ("git.patch", files.get("git.patch")),
                        ("metadata.json", files.get("metadata.json"))):
        if item is None:
            incomplete.append(label)
    if proof["raw"] != proof["cleaned"] and "git.patch.raw" not in files:
        incomplete.append("git.patch.raw")
    meta = parse(files["metadata.json"]) if "metadata.json" in files else None
    for label, record in (("state", state), ("metadata.json", meta)):
        if record is None:
            continue
        require(record["instance_id"] == iid and record["run_id"] == run and
                record["model"] == MODEL, "Foreign upstream record")
        if record["state"] in ("running", "failed"):
            incomplete.append(label + ":" + record["state"])
        else:
            require(record["state"] in ("patch_collected", "timeout") and
                    record["patch_empty"] is proof["empty"], "Inconsistent patch state")
    if meta is not None and state is not None:
        require(all(k in meta and encode(meta[k]) == encode(v) for k, v in state.items()),
                "Conflicting upstream status")
    if incomplete:
        worker = parse(files["worker.json"])
        require(worker["success"] is True and worker["timeout"] is False and worker["finish"] == "stop" and
                type(worker["exit_code"]) is int and worker["exit_code"] == 0,
                "Require a successful worker before using an interrupted collection")
    return dict(version=1, instance_id=iid, run=run, task_sha256=sha(encode(task)),
                inputs={k:sha(files[k]) for k in INPUTS + OPTIONAL if k in files},
                state_sha256=None if state is None else sha(encode(state)), prediction=original,
                missing_or_unfinished=incomplete, patch_sha256=sha(patch))


def bind_submission(iid, run, task, folder, state, prediction):
    """Write once before grading. A vanished original after this point is an error."""
    files = {k:read_bytes(folder / k, folder) for k in INPUTS + OPTIONAL
             if k in INPUTS or (folder / k).exists() or (folder / k).is_symlink()}
    record = submission(iid, run, task, files, state, prediction)
    path = folder / "submission.json"
    if path.exists() or path.is_symlink():
        require(read_bytes(path, folder) == encode(record), "Submission or original evidence changed")
    else:
        require(not (folder / "grading.json").exists(), "Submission receipt missing after dispatch")
        safe_write(path, encode(record))
    return record


def verification(expected, files):
    """Receipt for an official parser reading of the exact graded bytes."""
    require(sha(files["patch.diff"]) == expected["patch_sha256"] and
            sha(files["eval.sh"]) == expected["script_sha256"], "Unexpected parser inputs")
    return dict(version=1, instance_id=expected["instance_id"], contract_sha256=sha(encode(expected)),
                files={k:sha(files[k]) for k in ("patch.diff","eval.sh","test_output.txt","report.json")})
