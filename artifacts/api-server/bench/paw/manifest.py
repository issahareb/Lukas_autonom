# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Reproducible pre-registration. Never execute graders or export task bodies."""
from collections import Counter
import hashlib
import json
from pathlib import Path
import subprocess
import sys

import yaml

from vergleich import REV

PREVIOUS = {"T033", "T054"}
# A public upstream issue quotes part of this task. Keep the original pilot
# selection frozen and exclude it from claims of unseen validation.
EXPOSED = {"T079"}


def tasks(repo):
    def git(*args):
        return subprocess.check_output(["git", "-C", repo, *args])

    paths = git("ls-tree", "-r", "--name-only", REV, "data/pawbench-v1.0/tasks")
    records = []
    for path in paths.decode().splitlines():
        if not path.endswith(".md"):
            continue
        data = git("show", REV + ":" + path)
        meta = yaml.safe_load(data.split(b"---", 2)[1])
        labels = meta["labels"]
        records.append(dict(
            file_id=Path(path).stem.split("_")[0], task_id=meta["id"],
            scenario=labels["scenario"].split("/")[0], level=labels["complexity"],
            environment=labels["environment"], grading=meta["grading_type"],
            timeout=meta["timeout_seconds"], sha256=hashlib.sha256(data).hexdigest(),
        ))
    if ({r["file_id"] for r in records} != {f"T{i:03}" for i in range(1, 151)}
            or len(records) != 150 or len({r["task_id"] for r in records}) != 150):
        raise ValueError("Incomplete or ambiguous task inventory")
    return records


def pilot(rows):
    # Approximate 10% quotas, then maximize scenario diversity. The digest
    # breaks ties independently of file ordering, grades or prompt contents.
    quotas = dict(level={"L1": 1, "L2": 3, "L3": 11},
                  environment={"open": 2, "closed": 13},
                  grading={"hybrid": 12, "automated": 2, "llm_judge": 1})
    counts = Counter()
    selected = set()
    for _ in range(15):
        candidates = [r for r in rows if r["file_id"] not in PREVIOUS | selected
                      and all(q[r[k]] > 0 for k, q in quotas.items())]
        if not candidates:
            raise ValueError("Pilot quotas not met")
        row = min(candidates, key=lambda r: (counts[r["scenario"]], r["sha256"]))
        selected.add(row["file_id"])
        counts[row["scenario"]] += 1
        for key, quota in quotas.items():
            quota[row[key]] -= 1
    return selected


if __name__ == "__main__":
    rows = tasks(Path(sys.argv[1]))
    chosen = pilot(rows)
    for row in rows:
        key = row["file_id"]
        row["split"] = ("previous" if key in PREVIOUS else "pilot" if key in chosen
                        else "exposed" if key in EXPOSED else "holdout")
    print(json.dumps(dict(revision=REV, tasks=rows), sort_keys=True, indent=2))
