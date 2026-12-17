# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Count unresolved inputs without exposing filenames, prompts or file contents."""
import argparse
from collections import Counter
import json
from pathlib import Path
import subprocess

from manifest import REV, pilot, tasks
from stage import dataset, load


def audit(repo):
    rows = tasks(repo)
    selected = set(pilot(rows))
    tracked = subprocess.check_output(
        ["git", "-C", repo, "ls-tree", "-r", "--name-only", "-z", REV]
    ).decode().split("\0")
    names = {Path(path).name.casefold() for path in tracked if path}
    missing = Counter()
    types = Counter()
    matched = 0
    count = 0
    with dataset(repo) as (data, loader, backend):
        for row in rows:
            task = load(row, data, loader)
            for spec in task.workspace_files:
                count += 1
                if "content" in spec:
                    continue
                source = spec["source"]
                if backend._resolve_workspace_source(data / "assets", task, source) is not None:
                    continue
                missing[row["file_id"]] += 1
                path = Path(source)
                suffix = path.suffix.casefold()
                types[suffix if suffix in (".log", ".csv", ".json") else "other"] += 1
                matched += path.name.casefold() in names
    return dict(revision=REV, tasks=len(rows), inputs=count, blocked=len(missing),
                pilot_blocked=len(selected.intersection(missing)), missing=sum(missing.values()),
                unresolved_types=dict(types), same_basename_in_git=matched)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repo", type=Path)
    report = audit(parser.parse_args().repo)
    print(json.dumps(report, sort_keys=True))
    raise SystemExit(1 if report["missing"] else 0)
