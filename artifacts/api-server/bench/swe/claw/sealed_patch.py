# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Protect the *unchanged* upstream diff while the original workspace still exists."""
import hashlib
import json
import math
import os
from pathlib import Path
import re
import stat
import tempfile
from types import SimpleNamespace


class Problem(ValueError):
    """Stop the run without charging for the next task."""


def require(condition, label):
    if not condition:
        raise Problem(label)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def encode(value):
    return (json.dumps(value, sort_keys=True, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n").encode()


def parse(data):
    def pairs(items):
        result = dict(items)
        require(len(result) == len(items), "Duplicate JSON field")
        return result

    def finite(text):
        n = float(text)
        require(math.isfinite(n), "Invalid JSON number")
        return n

    try:
        return json.loads(data, object_pairs_hook=pairs, parse_constant=finite, parse_float=finite)
    except (ValueError, RecursionError, OverflowError) as error:
        raise Problem("Invalid JSON record") from error


def read_bytes(path, root=None):
    if root is not None:
        require(path.is_relative_to(root) and all(not item.is_symlink() for item in
                (path, *[p for p in path.parents if p.is_relative_to(root)])), "Unsafe path")
    require(path.is_file() and not path.is_symlink(), "Missing or unsafe file " + path.name)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd, "rb") as f:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1, "Expected private regular file")
        return f.read()


def read_json(path, root=None):
    return parse(read_bytes(path, root))


def safe_write(path, data):
    """Durably create or refuse. A torn write can never replace an earlier receipt."""
    require(path.parent.is_dir() and not path.parent.is_symlink(), "Invalid evidence directory")
    fd, stage = tempfile.mkstemp(prefix=".part-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.link(stage, path)
    finally:
        os.unlink(stage)
    directory = os.open(path.parent, os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def identity(instance, base):
    require(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*", instance) and
            re.fullmatch(r"[0-9a-f]{40}", base), "Invalid instance or base revision")
    return {"instance_id": instance, "base_commit": base}


def checkpoint(directory, instance, base):
    value = read_json(directory / "capture.json", directory)
    require(isinstance(value, dict), "Invalid collection record")
    digest = value.pop("digest", None)
    require(digest == sha(encode(value)), "Collection checkpoint changed")
    for key, expected in identity(instance, base).items():
        require(value.get(key) == expected, "Foreign collection checkpoint")
    require(value.get("version") == 1 and type(value.get("empty")) is bool and
            isinstance(value.get("raw"), str) and isinstance(value.get("cleaned"), str),
            "Malformed collection checkpoint")
    return value


def capture(directory: Path, instance, base, original, execute, clean, empty, *, recover=None, idle_collection=False):
    """Use the exact pinned collector. Reject an error before it can become an empty prediction.

    The only retry is the same failed housekeeping command. No solver call, patch selection,
    prompt change or second grade is possible here. A timeout on a mutating operation leaves an
    unknown state and is never blindly retried.
    """
    proof = identity(instance, base)
    if idle_collection:
        proof["idle_collection"] = True
    stages = ("cd /testbed && git add -A", "cd /testbed && for f in $(git diff --cached --name-only); do ",
              "cd /testbed && git diff --no-color --cached " + base)
    stage = recovered = 0

    def checked(cmd, timeout=300):
        nonlocal stage, recovered
        require(stage < 3 and (cmd.startswith(stages[stage]) if stage == 1 else cmd == stages[stage]),
                "Unexpected upstream collection sequence")
        for attempt in range(2):
            r = execute(cmd, timeout=timeout)
            if r.exit_code == 0:
                stage += 1
                return r
            pressure = any(reason in r.stderr.lower() for reason in (
                "resource temporarily unavailable", "unable to start container process",
                "cannot fork", "failed to start exec", "cannot allocate memory"))
            read_timeout = stage == 2 and r.exit_code == -1 and r.stderr == "TIMEOUT"
            if attempt or not (pressure or read_timeout):
                raise Problem("Patch collection failed at stage " + str(stage + 1))
            if pressure and recover:
                recover()
            recovered += 1
        raise Problem("Collection did not complete")

    raw = original(SimpleNamespace(run_in_container=checked), base)
    require(stage == 3 and isinstance(raw, str), "Collector did not finish")
    cleaned = clean(raw)
    proof.update(version=1, raw=raw, cleaned=cleaned, empty=empty(cleaned), recovered_commands=recovered)
    safe_write(directory / "capture.json", encode(dict(proof, digest=sha(encode(proof)))))
    require(checkpoint(directory, instance, base) == proof, "Cannot reopen saved patch")
    return raw
