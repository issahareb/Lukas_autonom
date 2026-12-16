# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Offline preflight of official PawBench inputs. No agent, grader or API call."""
import argparse
from collections import Counter
import fcntl
import hashlib
import json
import os
from pathlib import Path
import tempfile
import time

from manifest import REV, pilot, tasks
from stage import dataset, digest, fingerprint, load, workspace


def write_checkpoint(path, report):
    # The directory also needs to be synced for the rename to survive a reboot.
    file = tempfile.NamedTemporaryFile(dir=path.parent, mode="w", delete=False)
    try:
        with file:
            json.dump(report, file, sort_keys=True, allow_nan=False)
            file.flush()
            os.fsync(file.fileno())
        os.replace(file.name, path)
    finally:
        Path(file.name).unlink(missing_ok=True)
    directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def inspect_task(task, assets, backend):
    if not task.prompt.strip():
        raise ValueError("Missing task prompt")
    files = {}
    missing = 0
    for spec in task.workspace_files:
        inline = "content" in spec
        dest = backend._safe_workspace_dest(spec["path" if inline else "dest"])
        if not dest or dest in files:
            raise ValueError("Unsafe or duplicate destination")
        if inline:
            checksum = hashlib.sha256(spec["content"].encode()).hexdigest()
        else:
            source = backend._resolve_workspace_source(assets, task, spec["source"])
            if source is None:
                missing += 1
                continue
            if not source.is_file() or backend._has_symlink(source):
                raise ValueError("Unsafe source")
            checksum = digest(source)
        files[dest] = checksum
    return dict(available=len(files), missing=missing,
                inputs=fingerprint(files))


def prepare(repo, out):
    # Load Python code and data solely from the pinned Git object, ignoring
    # local workspace changes, ignored files and untracked Python modules.
    with dataset(repo) as (data, loader, backend):
        rows = tasks(repo)
        chosen = pilot(rows)
        counts = Counter()
        blocked = []
        version = [digest(Path(__file__)), digest(Path(__file__).with_name("stage.py"))]
        for row in rows:
            key = row["file_id"]
            checkpoint = out / (key + ".json")
            identity = dict(revision=REV, task=row["sha256"], adapter=version)
            result = json.loads(checkpoint.read_text()) if checkpoint.exists() else {}
            if result.get("identity") != identity:
                task = load(row, data, loader)
                result = inspect_task(task, data / "assets", backend)
                if not result["missing"]:
                    with workspace(task, data / "assets", backend, result) as root:
                        if (root / "prompt.txt").read_bytes() != task.prompt.encode():
                            raise ValueError("Prompt mismatch")
                result["identity"] = identity
                write_checkpoint(checkpoint, result)
                counts["prepared"] += 1
            else:
                counts["resumed"] += 1
            for metric in ("available", "missing"):
                counts[metric] += result[metric]
            if result["missing"]:
                blocked.append(key)
            else:
                counts["verified_workspaces"] += 1
                counts["verified_files"] += result["available"]
            print(json.dumps(dict(task=key, missing=result["missing"])), flush=True)
        summary = dict(counts=counts, revision=REV, blocked=blocked,
                       blocked_pilot=sorted(chosen.intersection(blocked)))
        write_checkpoint(out / "summary.json", summary)
        print(json.dumps(summary), flush=True)
        return 2 if blocked else 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("repo", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    args.out.mkdir(mode=0o700, parents=True, exist_ok=True)
    if args.out.is_symlink() or args.out.stat().st_uid != os.getuid() or args.out.stat().st_mode & 0o077:
        raise SystemExit("Require a private output directory")
    with (args.out / ".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        start = time.monotonic()
        status = prepare(args.repo.resolve(), args.out)
        print("seconds", round(time.monotonic() - start, 3))
        raise SystemExit(status)
