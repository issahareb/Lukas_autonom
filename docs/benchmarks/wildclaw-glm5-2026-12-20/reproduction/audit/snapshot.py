# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Offline WildClawBench-Harbor input audit. Never imports or runs task code."""
import argparse
from collections import defaultdict
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat

HERE = Path(__file__).resolve().parent
DATASET = "internlm/WildClawBench-Harbor"
PINS = ("d7a269c737ca8864d85c459d5580374848f9ca0c", "c880033a1bd4023ffe0175bb2983b46719a7e36b")
TASK = re.compile(r"\d{2}_[a-zA-Z_0-9]+_task_\d+_[a-zA-Z0-9_-]+", re.ASCII)


def digest(rows):
    return hashlib.sha256(json.dumps(rows, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()


def fingerprint(entries):
    # Never distribute task contents, fixture paths, executable graders or expected answers.
    rows = sorted(entries)
    names = [r[0] for r in rows]
    if not rows or len(set(names)) != len(rows) or not {"task.toml", "instruction.md", "tests/checks.py"} <= set(names):
        raise ValueError("Incomplete or duplicated task manifest")
    return {
        "files": len(rows), "bytes": sum(r[1] for r in rows),
        "layout": digest([r[:2] for r in rows]),
        "lfs": [i for i, r in enumerate(rows) if len(r[2]) == 64],
        "contents": digest(rows),
    }


def manifest(metadata):
    if metadata["id"] != DATASET or metadata["sha"] not in PINS:
        raise ValueError("Unexpected source or revision")
    tasks = defaultdict(list)
    for f in metadata["siblings"]:
        path = f["rfilename"]
        if path in (".gitattributes", "README.md"):
            continue
        name, _, rest = path.partition("/")
        if (not TASK.fullmatch(name) or not rest or PurePosixPath(rest).is_absolute()
                or str(PurePosixPath(rest)) != rest or ".." in rest.split("/")):
            raise ValueError("Invalid path in public metadata")
        size = f["size"]
        lfs = f.get("lfs")
        value = lfs["sha256"] if lfs else f["blobId"]
        if (type(size) is not int or size < 0 or (lfs and lfs["size"] != size)
                or not re.fullmatch("[0-9a-f]{64}" if lfs else "[0-9a-f]{40}", value)):
            raise ValueError("Invalid content identifier")
        tasks[name].append((rest, size, value))
    if len(tasks) != 60:
        raise ValueError("Expected 60 Harbor tasks")
    return {name: fingerprint(items) for name, items in sorted(tasks.items())}


def make_index(documents):
    sources = {m["sha"]: manifest(m) for m in documents}
    if len(documents) != 2 or set(sources) != set(PINS) or set(sources[PINS[0]]) != set(sources[PINS[1]]):
        raise ValueError("Expected both pinned revisions and identical task names")
    return {"dataset": DATASET, "schema": 1, "snapshots": sources}


def hash_descriptor(fd, count, lfs):
    if lfs:
        h = hashlib.sha256()
    else:
        # Git blob identity is a compatibility format, not a trust guarantee.
        h = hashlib.sha1(usedforsecurity=False)
        h.update(f"blob {count}\0".encode())
    while count:
        block = os.read(fd, min(count, 1024 * 1024))
        if not block:
            raise ValueError("Truncated file")
        h.update(block)
        count -= len(block)
    if os.read(fd, 1):
        raise ValueError("File grew during verification")
    return h.hexdigest()


def walk(fd, limit, layout=None, large=None, prefix="", result=None):
    """Only regular files in a local copy. Pin each directory descriptor, including during hashing."""
    if result is None:
        result = []
    if prefix.count("/") > 50:
        raise ValueError("Excessive depth")
    with os.scandir(fd) as entries:
        for entry in entries:
            name = entry.name
            relative = prefix + name
            current = os.stat(name, dir_fd=fd, follow_symlinks=False)
            if stat.S_ISDIR(current.st_mode):
                sub = os.open(name, os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY, dir_fd=fd)
                try:
                    walk(sub, limit, layout, large, relative + "/", result)
                finally:
                    os.close(sub)
                continue
            if not stat.S_ISREG(current.st_mode) or len(result) >= limit:
                raise ValueError("Unexpected entry or too many files")
            record = (relative, current.st_size)
            if layout is None:
                result.append(record)
                continue
            if record not in layout:
                raise ValueError("Layout changed")
            file_fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
            try:
                before = os.fstat(file_fd)
                if (not stat.S_ISREG(before.st_mode) or not os.path.samestat(before, current)
                        or before.st_size != current.st_size):
                    raise ValueError("File replaced")
                value = hash_descriptor(file_fd, before.st_size, relative in large)
                after = os.fstat(file_fd)
                if (before.st_mtime_ns, before.st_ctime_ns) != (after.st_mtime_ns, after.st_ctime_ns):
                    raise ValueError("File changed during verification")
            finally:
                os.close(file_fd)
            result.append((*record, value))
    return sorted(result)


def inspect_task(root_fd, name, refs):
    if not TASK.fullmatch(name):
        raise ValueError("Invalid task ID")
    paths = max(r["files"] for r in refs.values())
    try:
        fd = os.open(name, os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY, dir_fd=root_fd)
    except FileNotFoundError:
        return {"status": "missing", "matches": []}
    except OSError:
        return {"status": "unreadable", "matches": []}
    try:
        # Check names and lengths before opening any file. A pointer-only checkout,
        # a modified layout or arbitrary unrelated data must not pass.
        files = walk(fd, paths)
        shape = digest(files)
        matches, checked = [], {}
        for revision, spec in refs.items():
            if shape != spec["layout"]:
                continue
            indexes = tuple(spec["lfs"])
            if indexes not in checked:
                large = {files[i][0] for i in indexes}
                actual = walk(fd, paths, set(files), large)
                checked[indexes] = digest(actual)
            if checked[indexes] == spec["contents"]:
                matches.append(revision)
        status = "verified" if matches else "content-mismatch" if checked else "layout-mismatch"
        return {"status": status, "matches": sorted(matches)}
    except (OSError, ValueError):
        return {"status": "unreadable", "matches": []}
    finally:
        os.close(fd)


def audit(root, index):
    snaps = index["snapshots"]
    names = sorted(snaps[PINS[0]])
    if (set(snaps) != set(PINS) or index["schema"] != 1 or index["dataset"] != DATASET
            or sorted(snaps[PINS[1]]) != names or len(names) != 60):
        raise ValueError("Invalid reference")
    fd = os.open(root, os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY)
    try:
        extras = sum(1 for n in os.listdir(fd) if TASK.fullmatch(n) and n not in names)
        rows = {name: inspect_task(fd, name, {rev: snaps[rev][name] for rev in PINS}) for name in names}
    finally:
        os.close(fd)
    matches = [rev for rev in PINS if not extras and all(rev in r["matches"] for r in rows.values())]
    return {"dataset": DATASET, "matching_revisions": matches, "extra_task_directories": extras,
            "verified_tasks": sum(bool(r["matches"]) for r in rows.values()), "tasks": rows}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", type=Path, help="Local, unmodified, materialized dataset root (Linux)")
    mode.add_argument("--metadata", nargs=2, type=Path, help="Regenerate the reference from the two pinned public API exports")
    args = parser.parse_args()
    if args.metadata:
        out = make_index([json.loads(p.read_text(encoding="utf-8")) for p in args.metadata])
        print(json.dumps(out, indent=2, sort_keys=True))
        return 0
    if not hasattr(os, "O_NOFOLLOW") or not hasattr(os, "O_DIRECTORY"):
        parser.error("Verification needs POSIX directory descriptors")
    try:
        out = audit(args.check, json.loads((HERE / "pins.json").read_text()))
    except (ValueError, OSError):
        parser.error("Unable to inspect an ordinary local dataset directory")
    print(json.dumps(out, indent=2, sort_keys=True))
    return 0 if len(out["matching_revisions"]) == 1 else 1


if __name__ == "__main__":
    raise SystemExit(main())
