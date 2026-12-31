# SPDX-License-Identifier: AGPL-3.0-only
"""Read six private pilot snapshots offline. No extraction, runner or upload."""
import argparse
import re
import sys
from pathlib import Path
from zipfile import ZipFile

adapter = Path(__file__).resolve().parents[2] / "artifacts/api-server/bench/swe/claw"
sys.path.insert(0, str(adapter))
from pilot import LOCK, SPLITS, MODEL, EFFORT, check_archive, grade
from guarded_infer import TURNS, TIMEOUT
from sealed_patch import encode, parse, require, sha


def read_split(path, digest, split):
    require(re.fullmatch("[a-f0-9]{64}", digest), "Bad independent digest")
    manifest = check_archive(path, digest)
    require(manifest["purpose"] == "private_run_diagnostics" and
            manifest["complete"] is True and not manifest["issues"] and
            manifest["split"] == split, "Incomplete or synthetic archive")
    name, size = SPLITS[split]
    with ZipFile(path) as archive:
        raw = archive.read("instances.txt")
        ids = raw.decode().splitlines()
        require(sha(raw) == LOCK["sha256"][name] and len(ids) == len(set(ids)) == size,
                "Unexpected task inventory")
        plan = parse(archive.read("contract.json"))
        require(plan["version"] == 1 and plan["run"] == manifest["run"] and
                plan["upstream"] == LOCK["commit"] and plan["split"] == split and
                plan["ids"] == ids and set(plan["tasks"]) == set(ids) and
                (plan["model"], plan["effort"], plan["turns"], plan["timeout"]) ==
                (MODEL, EFFORT, TURNS, TIMEOUT), "Wrong frozen plan")
        require(re.fullmatch("[0-9a-f]{64}", plan["preparation"]), "Missing preparation")
        common = {k: plan[k] for k in ("installed", "protocol", "node", "python")}
        require(all(common.values()) and all(common["installed"].get(k) == v
                for k, v in {**LOCK["sha256"], **LOCK["installed"]}.items()), "Unpinned checkout")
        require(all(k in common["installed"] for k in
                ("claw_swebench/claws/lukas.py", "lukas/lukas-coder.mjs")), "Missing adapter")
        require(len(manifest["tasks"]) == size, "Incomplete task set")
        results = []
        for iid, row in zip(ids, manifest["tasks"], strict=True):
            require(row["instance_id"] == iid and not row["missing"] and "incident" not in row,
                    "Missing evidence")
            task = plan["tasks"][iid]
            require(task["evidence_version"] == 2 and task["image_id"] and task["grader"],
                    "Missing environment")
            prefix = "tasks/" + iid + "/"
            report = "reports/" + iid + "/"
            files = manifest["files"]
            transcript = files[prefix + "lukas/transcript.jsonl"]
            patch = files.get(prefix + "git.patch")
            submission = files[prefix + "submission.json"]
            if row["status"] == "empty_patch":
                require(row["empty"] is True and report + "report.json" not in files and
                        patch in (None, sha(b"")), "Invalid empty verdict")
                verdict = "empty_patch"
            else:
                verdict = grade(parse(archive.read(report + "report.json")), iid,
                                archive.read(report + "test_output.txt"), False)
                require(not row["empty"] and row["status"] == verdict and
                        verdict in ("resolved", "unresolved"), "Verdict discrepancy")
            results.append(dict(id=iid, verdict=verdict, patch_sha256=patch,
                                submission_sha256=submission, transcript_sha256=transcript,
                                report_sha256=files.get(report + "report.json"),
                                recovered="recovered" in row))
    return plan, common, results


def series(items):
    require(len(items) == 6, "Three verified/multilingual pairs required")
    seen = set()
    preparations = set()
    settings = {}
    passes = []
    for index in range(3):
        records = []
        evidence = []
        for pos, split in enumerate(("verified", "multilingual")):
            path, digest = items[index * 2 + pos]
            plan, common, rows = read_split(path, digest, split)
            require(plan["run"] not in seen and plan["preparation"] not in preparations,
                    "Repeated run or preparation")
            seen.add(plan["run"])
            preparations.add(plan["preparation"])
            # Runtime includes the daemon identity and may change between reviewers.
            fingerprint = sha(encode(common))
            split_key = sha(encode(plan["tasks"]))
            for key, value in (("adapter", fingerprint), (split, split_key)):
                require(settings.setdefault(key, value) == value, "Different plans or task images")
            evidence.append(dict(split=split, archive_sha256=digest, environment_sha256=split_key))
            records.extend(rows)
        require(len({r["id"] for r in records}) == 350, "Duplicate tasks")
        total = sum(r["verdict"] == "resolved" for r in records)
        passes.append(dict(number=index+1, resolved=total, evidence=evidence, outcomes=records))
    counts = [p["resolved"] for p in passes]
    return dict(scope="archive recount only", upstream=LOCK["commit"], model=MODEL,
                effort=EFFORT, turns=TURNS, seconds=TIMEOUT, adapter_sha256=settings["adapter"],
                attempts=1050, mean_percent=round(sum(counts)*100/1050, 4),
                resolved_range=[min(counts), max(counts)], passes=passes)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--archive", nargs=2, action="append", required=True, metavar=("ZIP", "SHA256"))
    args = cli.parse_args()
    output = series([(Path(path), digest) for path, digest in args.archive])
    sys.stdout.buffer.write(encode(output))
