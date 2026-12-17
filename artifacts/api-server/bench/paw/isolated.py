# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Offline automated checks only. Never send judge credentials to graders."""
import io
import json
import math
from pathlib import Path
import re
import subprocess
import tarfile
import uuid

from manifest import REV

DOCKER = ["docker", "--context", "lukas-rootless"]
IMAGE = "lukas-paw-grader:v1"

WORKER = """
import json, os, sys, tarfile
from pathlib import Path
output = os.dup(1)
os.dup2(os.open(os.devnull, os.O_WRONLY), 1)
assert os.getuid() == 65534
for name, value in (("memory", "1073741824"), ("cpu", "100000 100000"), ("pids", "64")):
    assert Path("/sys/fs/cgroup", name + ".max").read_text().strip() == value
with tarfile.open(fileobj=sys.stdin.buffer, mode="r|") as archive:
    archive.extractall(filter="data")
sys.path.insert(0, "/tmp")
from pawbench import TaskLoader, grader
loader = TaskLoader(Path("tasks"))
task = loader.load_task(next(Path("tasks").glob("*.md")))
if task.grading_type == "llm_judge":
    raise ValueError("No automated checks")
Path("files").mkdir(exist_ok=True)
events = json.loads(Path("events.json").read_text())
result = grader._grade_automated(task, dict(workspace="/tmp/files", transcript=events))
if result.notes or not result.breakdown:
    raise ValueError("No checks returned")
payload = json.dumps(result.breakdown, allow_nan=False).encode()
assert len(payload) <= 65536
with os.fdopen(output, "wb") as stream:
    stream.write(payload)
"""


def grade(repo, key, workspace, events):
    if not re.fullmatch("T[0-9]{3}", key):
        raise ValueError("Invalid task")
    security = subprocess.check_output(DOCKER + ["info", "--format", "{{json .SecurityOptions}}"])
    if "name=rootless" not in json.loads(security):
        raise RuntimeError("Rootless daemon required")
    archive = io.BytesIO()
    raw = subprocess.check_output(["git", "-C", repo, "archive", REV, "pawbench",
                                   f"data/pawbench-v1.0/tasks/{key}_*.md"])
    with tarfile.open(fileobj=archive, mode="w") as out:
        with tarfile.open(fileobj=io.BytesIO(raw)) as source:
            for item in source:
                if item.isfile():
                    if item.name.startswith("data/"):
                        item.name = "tasks/" + Path(item.name).name
                    out.addfile(item, source.extractfile(item))
        payload = json.dumps(events).encode()
        info = tarfile.TarInfo("events.json")
        info.size = len(payload)
        out.addfile(info, io.BytesIO(payload))
        if workspace.is_symlink() or not workspace.is_dir():
            raise ValueError("Require private workspace")
        for path in workspace.rglob("*"):
            if path.is_symlink() or not (path.is_dir() or path.is_file() and path.stat().st_nlink == 1):
                raise ValueError("Unsafe workspace entry")
            if archive.tell() + path.stat().st_size > 128 * 1024**2:
                raise ValueError("Oversized workspace")
            out.add(path, "files/" + str(path.relative_to(workspace)), recursive=False)

    name = "lukas-grade-" + uuid.uuid4().hex
    cmd = DOCKER + ["run", "--pull=never", "--rm", "-i", "--name", name,
                    "--network=none", "--read-only", "--cap-drop=ALL",
                    "--security-opt=no-new-privileges", "--user=65534:65534",
                    "--memory=1g", "--memory-swap=1g", "--cpus=1", "--pids-limit=64",
                    "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=384m,mode=1777",
                    "--log-driver=none", "-e", "OPENBLAS_NUM_THREADS=1", IMAGE,
                    "timeout", "-k", "5", "110", "python", "-IBc", WORKER]
    try:
        result = subprocess.run(cmd, input=archive.getvalue(), stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, timeout=125, check=True)
    finally:
        subprocess.run(DOCKER + ["rm", "-f", name], capture_output=True, timeout=15)
    scores = json.loads(result.stdout)
    if not isinstance(scores, dict) or not scores or not all(
            isinstance(v, (int, float)) and math.isfinite(v) and 0 <= v <= 1 for v in scores.values()):
        raise ValueError("Invalid automated results")
    return scores
