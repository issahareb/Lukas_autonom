# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Independent first-attempt markers beside the private grading specifications."""
import re

from sealed_patch import encode, read_bytes, require, safe_write, sha

ANCHOR = ".lukas-plan"
PREFIX = ".lukas-claim-"
PHASES = ("dispatch", "grading")


def plan_tag(checksum):
    require(isinstance(checksum, str) and re.fullmatch(r"[a-f0-9]{64}", checksum), "Invalid plan digest")
    return encode(dict(version=1, plan=checksum))


def exists(path):
    return path.exists() or path.is_symlink()


def unused(specs):
    # A failed preflight may have written some frozen input specifications.
    # Those alone do not consume a run. Once the second copy is bound, the
    # run cannot be prepared again even if the agent directory disappears.
    require(not specs.is_symlink() and not exists(specs / ANCHOR) and
            not any(specs.glob(PREFIX + "*")), "Grader already holds this run. Keep both workspaces.")


def bind(specs, checksum):
    unused(specs)
    safe_write(specs / ANCHOR, plan_tag(checksum))


def check_plan(specs, checksum, add=None):
    raw = read_bytes(specs / ANCHOR, specs)
    require(raw == plan_tag(checksum), "Grader belongs to another preparation")
    if add:
        add("continuity/plan.json", raw)


def witness(specs, iid, phase):
    require(phase in PHASES and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", iid), "Invalid attempt key")
    return specs / f"{PREFIX}{phase}-{iid}"


def receipt(task, checksum, phase, data):
    record = dict(version=1, plan=checksum, task=task.name, phase=phase, marker_sha256=sha(data))
    if phase == "dispatch":
        # A fresh workspace has a different container even for the same prompt.
        record["intent_sha256"] = sha(read_bytes(task / "intent.json", task))
        record["container_sha256"] = sha(read_bytes(task / "container.json", task))
    return encode(record)


def reserve(specs, checksum, task, phase, data):
    """Write once in the grader's workspace before the primary marker and handoff."""
    check_plan(specs, checksum)
    destination = witness(specs, task.name, phase)
    safe_write(destination, receipt(task, checksum, phase, data))


def check_task(specs, checksum, task, add=None):
    """Check both copies. Neither can authorize recreating the other."""
    for phase in PHASES:
        primary = task / (phase + ".json")
        mirror = witness(specs, task.name, phase)
        if not exists(primary) and not exists(mirror):
            continue
        data = read_bytes(primary, task)
        raw = read_bytes(mirror, specs)
        require(raw == receipt(task, checksum, phase, data),
                "Unmatched attempt records. Restore the original evidence.")
        if phase == "grading":
            require(exists(task / "dispatch.json"), "Grading without an agent attempt")
        if add:
            add(f"continuity/{task.name}/{phase}.json", raw)
