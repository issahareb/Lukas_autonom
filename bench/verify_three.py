# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Read-only aggregation of six restored, frozen Claw-SWE evidence bundles."""
from pathlib import Path
import json
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "artifacts/api-server/bench/swe/claw"))
from guarded_infer import MODEL, EFFORT, TIMEOUT, TURNS
from pilot import LOCK, SPLITS, compare_restored
from sealed_patch import encode, parse, read_bytes, read_json, require, sha


def restore(entry, split):
    run = entry["run"]
    require(isinstance(run, str) and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,80}", run),
            "Invalid run identifier")
    bench, work, archive = (Path(entry[key]) for key in ("bench", "work", "archive"))
    require(all(p.is_absolute() for p in (bench, work, archive)), "Use absolute evidence paths")
    manifest = compare_restored(archive, entry["archive_sha256"], bench, work, run, split,
                                False, entry["plan_sha256"])
    raw = read_bytes(bench / "artifacts" / run / "contract.json", bench)
    require(sha(raw) == entry["plan_sha256"], "Plan changed while reading")
    return manifest, parse(raw)


def summarize(passes):
    require(isinstance(passes, list) and len(passes) == 3, "Exactly three passes required")
    seen = {key: set() for key in ("run", "preparation", "archive_sha256", "plan_sha256")}
    controls, task_sets, totals, runtimes = set(), {}, [], set()
    for pair in passes:
        require(isinstance(pair, dict) and set(pair) == set(SPLITS), "Both splits required")
        solved = 0
        for split, (_, count) in SPLITS.items():
            entry = pair[split]
            evidence, plan = restore(entry, split)
            for key, values in seen.items():
                value = plan[key] if key == "preparation" else entry[key]
                require(isinstance(value, str) and value and value not in values, "Missing or reused evidence")
                values.add(value)
            require(evidence["purpose"] == "private_run_diagnostics" and evidence["complete"] is True
                    and not evidence["issues"] and evidence["expected"] == count
                    and evidence["run"] == entry["run"] == plan["run"]
                    and evidence["split"] == plan["split"] == split, "Incomplete or mismatched split")
            require(plan["model"] == MODEL and plan["effort"] == EFFORT and
                    plan["turns"] == TURNS and plan["timeout"] == TIMEOUT and
                    plan["upstream"] == LOCK["commit"], "Different model or limits")
            controls.add(sha(encode({k: plan[k] for k in ("installed", "protocol", "node", "python")})))
            runtimes.add(plan["runtime"])
            rows = evidence["tasks"]
            ids = [row["instance_id"] for row in rows]
            require(len(ids) == len(set(ids)) == count and ids == plan["ids"] and
                    set(ids) == set(plan["tasks"]), "Missing, duplicate or reordered task")
            signature = sha(encode([[i, plan["tasks"][i]] for i in ids]))
            require(task_sets.setdefault(split, signature) == signature, "Changed tasks, grader or images")
            for row in rows:
                require(row["status"] in ("resolved", "unresolved", "empty_patch") and
                        "incident" not in row, "Unresolved evidence incident")
                solved += int(row["status"] == "resolved")
        totals.append(solved)
    require(len(controls) == 1, "Changed adapter or runtime versions")
    return dict(scope="private offline review only", official=False,
                tasksPerPass=350, resolved=totals, assigned=1050, mean=sum(totals)/1050,
                range=[min(totals)/350, max(totals)/350], distinctRuntimeKeys=len(runtimes))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python3 -I -B bench/verify_three.py PRIVATE_INDEX.json")
    try:
        print(json.dumps(summarize(read_json(Path(sys.argv[1]))), allow_nan=False))
    except (ValueError, KeyError, TypeError, OSError, AttributeError):
        sys.exit("Incomplete, inconsistent or unreadable evidence. Check each split with pilot.py.")
