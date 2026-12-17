# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""One private workspace per task, populated by the pinned PawBench backend."""
import asyncio
from contextlib import contextmanager
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from manifest import REV


@contextmanager
def dataset(repo):
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        with subprocess.Popen(["git", "-C", repo, "archive", REV, "pawbench",
                               "data/pawbench-v1.0"], stdout=subprocess.PIPE) as archive:
            subprocess.run(["tar", "-xf", "-", "-C", root], stdin=archive.stdout, check=True)
            if archive.wait():
                raise RuntimeError("Pinned archive unavailable")
        if any(name == "pawbench" or name.startswith("pawbench.") for name in sys.modules):
            raise RuntimeError("Require a fresh loader process")
        sys.path.insert(0, tmp)
        try:
            from pawbench import TaskLoader, backend
            data = root / "data/pawbench-v1.0"
            yield data, TaskLoader(data / "tasks"), backend
        finally:
            sys.path.remove(tmp)
            for name in list(sys.modules):
                if name == "pawbench" or name.startswith("pawbench."):
                    del sys.modules[name]


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def fingerprint(files):
    return hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()


def load(row, data, loader):
    path, = (data / "tasks").glob(row["file_id"] + "_*.md")
    if digest(path) != row["sha256"]:
        raise ValueError("Task checksum mismatch")
    task = loader.load_task(path)
    if task.task_id != row["task_id"] or task.timeout_seconds != row["timeout"]:
        raise ValueError("Task metadata mismatch")
    return task


class Destination:
    def __init__(self, path, backend):
        self.path = path
        self.root = Path(backend.WORKSPACE_ROOT)

    def target(self, remote):
        relative = Path(remote).relative_to(self.root)
        if not relative.parts or ".." in relative.parts:
            raise ValueError("Invalid destination")
        target = self.path / relative
        target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        return target

    async def execute_command(self, command):
        # The backend requests mkdir. Never execute shell text from task metadata.
        # target() creates each required parent directly.
        if not command.startswith("mkdir -p "):
            raise ValueError("Unexpected staging command")

    async def write_file(self, remote, content):
        with self.target(remote).open("xb") as file:
            file.write(content.encode())

    async def copy_to(self, source, remote):
        with source.open("rb") as src, self.target(remote).open("xb") as dest:
            shutil.copyfileobj(src, dest)


@contextmanager
def workspace(task, assets, backend, expected):
    if expected["missing"]:
        raise ValueError("Incomplete inputs")
    with tempfile.TemporaryDirectory(prefix="paw-task-") as tmp:
        root = Path(tmp)
        files = root / "files"
        files.mkdir(mode=0o700)
        asyncio.run(backend._stage_workspace_files(
            env=Destination(files, backend), task=task, assets_dir=assets,
            agent_name="lukas", verbose=False))
        actual = {str(f.relative_to(files)): digest(f) for f in files.rglob("*") if f.is_file()}
        if len(actual) != expected["available"] or fingerprint(actual) != expected["inputs"]:
            raise ValueError("Staged content differs from input manifest")
        (root / "prompt.txt").write_bytes(task.prompt.encode())
        yield root
