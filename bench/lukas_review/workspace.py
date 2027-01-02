# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Fixed guest helper for a disposable Linux container. No host paths in the wire format."""

import base64
import hashlib
import json
import os
import re
import secrets
import stat
import sys
from contextlib import contextmanager

PAGE = 16000
FORMATS = (".txt", ".md", ".csv", ".tsv", ".ics", ".json")
PRIVATE = re.compile(
    r"(^|[ ._-])(tokens?|credentials?|passwords?|secrets?|private|api[_-]?key|env|keys?)([ ._-]|$)",
    re.IGNORECASE,
)
DIR_FLAGS = getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0) | os.O_RDONLY


def check(condition):
    if not condition:
        raise ValueError()


def allowed(name):
    return (
        isinstance(name, str)
        and 1 <= len(name) <= 180
        and name[0] not in ".- "
        and name == name.strip()
        and name.isprintable()
        and "/" not in name
        and "\\" not in name
        and not PRIVATE.search(name)
    )


def parts(path):
    check(type(path) is str and len(path) <= 640)
    names = path.split("/") if path else []
    check(len(names) <= 12 and all(map(allowed, names)))
    return names


@contextmanager
def directory(root, names):
    fd = os.open(root, DIR_FLAGS)
    try:
        device = os.fstat(fd).st_dev
        for name in names:
            successor = os.open(name, DIR_FLAGS, dir_fd=fd)
            os.close(fd)
            fd = successor
            check(os.fstat(fd).st_dev == device)
        yield fd
    finally:
        os.close(fd)


def regular(doc, parent):
    return (
        stat.S_ISREG(doc.st_mode)
        and doc.st_nlink == 1
        and doc.st_dev == os.fstat(parent).st_dev
    )


def names_at(root, folder):
    with directory(root, parts(folder)) as parent:
        files = []
        with os.scandir(parent) as entries:
            for index, item in enumerate(entries):
                check(index < 4000)
                if not allowed(item.name):
                    continue
                meta = item.stat(follow_symlinks=False)
                if (
                    stat.S_ISDIR(meta.st_mode)
                    and meta.st_dev == os.fstat(parent).st_dev
                ):
                    files.append(item.name + "/")
                elif regular(meta, parent) and item.name.lower().endswith(FORMATS):
                    files.append(item.name)
        return {"ok": True, "files": sorted(files)[:200], "more": len(files) > 200}


def read_text(root, path, offset=0):
    names = parts(path)
    check(names and names[-1].lower().endswith(FORMATS) and type(offset) is int)
    with directory(root, names[:-1]) as parent:
        check(regular(os.stat(names[-1], dir_fd=parent, follow_symlinks=False), parent))
        fd = os.open(
            names[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent
        )
        with os.fdopen(fd, "rb") as stream:
            check(regular(os.fstat(fd), parent))
            data = stream.read(1_000_001)
    check(len(data) <= 1_000_000 and b"\x00" not in data)
    text = data.decode("utf-8")
    check(0 <= offset <= len(text))
    return {
        "ok": True,
        "text": text[offset : offset + PAGE],
        "more": offset + PAGE < len(text),
        "offset": offset,
    }


def save(root, filename, text):
    check(
        allowed(filename)
        and filename.lower().endswith(FORMATS)
        and type(text) is str
        and "\x00" not in text
    )
    data = text.encode("utf-8")
    check(0 < len(data) <= 32000)
    with directory(root, ["results"]) as folder:
        temp = ".review-" + secrets.token_hex(16)
        fd = os.open(
            temp,
            os.O_WRONLY | os.O_NOFOLLOW | os.O_CREAT | os.O_EXCL,
            0o600,
            dir_fd=folder,
        )
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
            # Publish atomically. link fails if a file, directory or link already exists.
            os.link(
                temp,
                filename,
                src_dir_fd=folder,
                dst_dir_fd=folder,
                follow_symlinks=False,
            )
        finally:
            os.unlink(temp, dir_fd=folder)
        try:
            os.fsync(folder)
        except OSError:
            return {"ok": False, "error": "outcome_unknown"}
    return {
        "ok": True,
        "path": "results/" + filename,
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
    }


def fingerprint(value):
    payload = json.dumps(value, sort_keys=True, ensure_ascii=False, allow_nan=False,
                         separators=(",", ":")).encode()
    return hashlib.sha256(payload).hexdigest()


def inspect_save(root, destination_hash, arguments_hash):
    """Read-only recovery probe. Matching bytes alone do not prove authorship."""
    with directory(root, ["results"]) as folder:
        with os.scandir(folder) as entries:
            for index, item in enumerate(entries):
                check(index < 4000)
                name = item.name
                if not allowed(name) or fingerprint("results/" + name) != destination_hash:
                    continue
                page = read_text(root, "results/" + name)
                text = page["text"]
                if page["more"]:
                    page = read_text(root, "results/" + name, PAGE)
                    check(not page["more"])
                    text += page["text"]
                matches = fingerprint({"filename":name, "text":text}) == arguments_hash
                return {"ok": True, "observation": "matches" if matches else "differs"}
    return {"ok": True, "observation": "absent"}


def destination(name, args):
    if name == "save_result":
        return "results/" + args["filename"]
    if name == "read_text":
        return args["path"]
    if name == "list_files":
        return args["directory"] or "."
    raise ValueError()


def perform(request, root="/tmp_workspace"):
    # The receipt is produced in the fixed executor after the operation.
    # It never comes from the model, generated file contents or tool arguments.
    if type(request) is dict and set(request) == {"name", "args", "action", "challenge"}:
        name, args = request["name"], request["args"]
        result = perform({"name": name, "args": args}, root)
        return {"result": result, "action": request["action"], "challenge": request["challenge"],
                "name": name, "args_hash": fingerprint(args),
                "target": destination(name, args)}

    try:
        check(
            sys.platform.startswith("linux")
            and hasattr(os, "O_NOFOLLOW")
            and hasattr(os, "O_DIRECTORY")
        )
        check(
            type(request) is dict
            and set(request) == {"name", "args"}
            and type(request["args"]) is dict
        )
        name, args = request["name"], request["args"]
        if name == "inspect_save" and set(args) == {"destination_hash", "arguments_hash"}:
            return inspect_save(root, **args)
        if name == "probe" and not args:
            with directory(root, []) as folder:
                try:
                    os.mkdir("results", mode=0o700, dir_fd=folder)
                except FileExistsError:
                    pass
            with directory(root, ["results"]) as output:
                check(os.access(".", os.W_OK | os.X_OK, dir_fd=output))
            return {"ok": True}
        if name == "list_files" and set(args) == {"directory"}:
            return names_at(root, args["directory"])
        if name == "read_text" and set(args) in ({"path"}, {"path", "offset"}):
            return read_text(root, **args)
        if name == "save_result" and set(args) == {"filename", "text"}:
            return save(root, **args)
    except FileExistsError:
        return {"ok": False, "error": "already_exists"}
    except (ValueError, TypeError, OSError, OverflowError):
        pass
    return {"ok": False, "error": "unavailable_or_outside_profile"}


if __name__ == "__main__":
    try:
        raw = base64.b64decode(sys.argv[1], validate=True)
        check(len(raw) <= 64000)
        result = perform(json.loads(raw))
        print(json.dumps(result, ensure_ascii=True, allow_nan=False))
    except (IndexError, ValueError, OSError, RecursionError):
        raise SystemExit(2) from None
