"""Offline preflight of official PawBench inputs. No agent, grader or API call."""
import argparse
from collections import Counter
import fcntl
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

from manifest import REV, pilot, tasks


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def write_checkpoint(path, report):
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", delete=False) as file:
        json.dump(report, file, sort_keys=True)
        file.flush()
        os.fsync(file.fileno())
    os.replace(file.name, path)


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
                inputs=hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest())


def prepare(repo, out):
    # Load Python code and data solely from the pinned Git object, ignoring
    # local workspace changes, ignored files and untracked Python modules.
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        archive = subprocess.check_output(
            ["git", "-C", repo, "archive", REV, "pawbench", "data/pawbench-v1.0"])
        subprocess.run(["tar", "-xf", "-", "-C", root], input=archive, check=True)
        del archive
        sys.path.insert(0, tmp)
        from pawbench import TaskLoader, backend

        data = root / "data/pawbench-v1.0"
        loader = TaskLoader(data / "tasks")
        rows = tasks(repo)
        chosen = pilot(rows)
        counts = Counter()
        blocked = []
        version = digest(Path(__file__))
        for row in rows:
            key = row["file_id"]
            checkpoint = out / (key + ".json")
            identity = dict(revision=REV, task=row["sha256"], adapter=version)
            result = json.loads(checkpoint.read_text()) if checkpoint.exists() else {}
            if result.get("identity") != identity:
                path, = (data / "tasks").glob(key + "_*.md")
                if digest(path) != row["sha256"]:
                    raise ValueError("Task checksum mismatch")
                task = loader.load_task(path)
                if task.task_id != row["task_id"] or task.timeout_seconds != row["timeout"]:
                    raise ValueError("Task metadata mismatch")
                result = inspect_task(task, data / "assets", backend)
                result["identity"] = identity
                write_checkpoint(checkpoint, result)
                counts["prepared"] += 1
            else:
                counts["resumed"] += 1
            for metric in ("available", "missing"):
                counts[metric] += result[metric]
            if result["missing"]:
                blocked.append(key)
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
