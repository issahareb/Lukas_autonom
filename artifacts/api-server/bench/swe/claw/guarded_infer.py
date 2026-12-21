# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Single-worker instrumentation of the pinned upstream run_one_instance.

The official prompt, workspace preparation, model loop, patch collector, cleaner,
prediction writer and state writer remain the ones selected by the pinned checkout.
"""
import os
from pathlib import Path
import re
import secrets
import subprocess

from sealed_patch import capture, checkpoint, encode, identity, parse, require, safe_write, sha

MODEL = "local:deepseek/deepseek-v4.1-flash"
EFFORT = "xhigh"
TIMEOUT = 3600
TURNS = 300


def inspect_workspace(name, image, expected_id=None):
    """Match our unique workspace, never restart an unrelated run or accept a shared mount."""
    require(re.fullmatch(r"lukas-task-[a-f0-9]{32}", name), "Unknown task container")
    result = subprocess.run(["docker", "container", "inspect", name],
                            capture_output=True, check=True, timeout=30)
    info, = parse(result.stdout)
    cid = info["Id"]
    require(re.fullmatch(r"[a-f0-9]{64}", cid) and (not expected_id or cid == expected_id) and
            info["Name"] == "/" + name and info["Image"] == image and
            info["HostConfig"]["NetworkMode"] == "none" and not info["HostConfig"]["Privileged"] and
            not info["Mounts"], "Container identity, isolation or image changed")
    require(type(info["State"]["Running"]) is bool, "Unknown container status")
    return info


def container_state(name, image, expected_id=None):
    info = inspect_workspace(name, image, expected_id)
    return info["Id"], info["State"]["Running"]


def require_idle(name, image, cid):
    """Prove the only process is the pinned workspace keeper. Never stop a running task."""
    def keeper():
        info = inspect_workspace(name, image, cid)
        state = info["State"]
        pid = state.get("Pid")
        require(state.get("Status") == "running" and state["Running"] is True and
                all(state.get(key) is False for key in ("Paused", "Restarting", "Dead", "OOMKilled")) and
                type(pid) is int and pid > 0 and info.get("ExecIDs", False) in (None, []) and
                info.get("Path") in ("tail", "/bin/tail", "/usr/bin/tail") and info.get("Args") == ["-f", "/dev/null"],
                "Cannot prove the original workspace is idle")
        return pid

    pid = keeper()
    # Read only numeric host PIDs. Do not fetch command lines or inspect the
    # environment of other processes. Recheck identity after the process list.
    listing = subprocess.run(["docker", "top", cid, "-eo", "pid"],
                             capture_output=True, timeout=30, check=True).stdout
    require(listing.split() == [b"PID", str(pid).encode()] and keeper() == pid,
            "Workspace is busy or changed during inspection")


def control(action, name, image, cid):
    require(action in ("restart", "stop", "start"), "Unexpected container operation")
    container_state(name, image, cid)
    subprocess.run(["docker", action, cid], capture_output=True, timeout=60, check=True)
    _, running = container_state(name, image, cid)
    require(running == (action != "stop"), "Unexpected container state")


def run_once(instance, run_id, image, multilingual, *, toy=None, credential=None, reserve_dispatch=None):
    from claw_swebench import orchestrator
    from claw_swebench.claws import get_adapter
    from claw_swebench.config import get_artifact_dir
    from claw_swebench.patch import clean_patch, is_empty_patch
    from claw_swebench.workspace import SWEBenchWorkspace

    iid, base = instance["instance_id"], instance["base_commit"]
    source = identity(iid, base)
    require(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*", run_id), "Invalid run identifier")
    root = get_artifact_dir(run_id, iid)
    require(not root.is_symlink() and not root.parent.is_symlink(), "Invalid artifact path")
    if toy is not None:
        require(run_id == "synthetic-pilot" and image == "toy" and os.environ.get("LUKAS_FIXTURE") ==
                "claw-swe-offline-v1" and (root / ".synthetic").read_text() == "offline-fixture",
                "Bad rehearsal marker")
    else:
        require(credential and re.fullmatch(r"sha256:[a-f0-9]{64}", image), "Missing credential or pinned image")
        require(callable(reserve_dispatch), "Use the prepared run for agent dispatch")
        root.mkdir(mode=0o700, exist_ok=False)
    adapter = get_adapter("lukas", model=MODEL, max_turns=TURNS, timeout=TIMEOUT, reasoning_effort=EFFORT)
    require(adapter.container_run_args(iid) == ["--network", "none"] and
            adapter.reasoning_effort == EFFORT and adapter.model == MODEL, "Adapter drift")
    name = "lukas-task-" + secrets.token_hex(16) if toy is None else toy.name
    safe_write(root / "intent.json", encode(dict(source, run_id=run_id, image=image, container=name,
               model=MODEL, effort=EFFORT, synthetic=toy is not None)))
    adapter._host_credential = credential
    adapter._guarded_task = root
    original_send = adapter.send_task

    def send(prompt, **kwargs):
        require(kwargs.get("container_name") == name and kwargs.get("instance_id") == iid and
                kwargs.get("artifact_dir") == root, "Dispatch identity mismatch")
        marker = encode(dict(source, run_id=run_id, prompt_sha256=sha(prompt.encode())))
        if toy is None:
            reserve_dispatch(marker)
        safe_write(root / "dispatch.json", marker)
        result = original_send(prompt, **kwargs)
        safe_write(root / "worker.json", encode({"exit_code": result.exit_code, "timeout": result.timeout,
                   "success": result.success, "finish": result.finish_reason, "usage": result.usage}))
        return result

    adapter.send_task = send

    class GuardedWorkspace(SWEBenchWorkspace):
        def __init__(self, instance_id, owner):
            require(instance_id == iid and owner is adapter, "Unexpected workspace identity")
            # A fresh unique name avoids upstream cleanup of another runner's instance.
            self.instance_id, self.adapter = iid, adapter
            self.image_name, self.container_name = image, name
            self._started, self.saved, self.cid = False, False, None

        def start(self):
            if toy is not None:
                return name
            # The pinned workspace normally removes a same-named container before starting.
            # Only use a fresh, random name, never a predictable shared task identifier.
            result = super().start()
            self.cid, running = container_state(name, image)
            require(running, "Container stopped during setup")
            safe_write(root / "container.json", encode({"id": self.cid}))
            return result

        def prepare_instance(self, base_commit, setup_gitignore=False):
            require(base_commit == base, "Wrong base revision")
            if toy is not None:
                return
            super().prepare_instance(base_commit, setup_gitignore=setup_gitignore)
            head = self.run_in_container("cd /testbed && git rev-parse HEAD")
            require(head.exit_code == 0 and head.stdout.strip() == base and self.is_repo_clean(),
                    "Checkout is dirty or does not match the selected base")

        def get_git_diff(self, base_commit):
            require(base_commit == base, "Patch base changed")
            execute = toy.run if toy is not None else self.run_in_container
            recover = toy.recover if toy is not None else lambda: control("restart", name, image, self.cid)
            raw = capture(root, iid, base, SWEBenchWorkspace.get_git_diff, execute,
                          clean_patch, is_empty_patch, recover=recover)
            self.saved = True
            return raw

        def cleanup(self):
            if toy is not None or not self._started:
                return
            if (root / "dispatch.json").exists() and not self.saved:
                # The only copy of the solution may still be in the writable layer.
                # Preserve it even if the orchestrator exits before writing predictions.
                control("stop", name, image, self.cid)
                return
            if self.cid:
                container_state(name, image, self.cid)
                self.container_name = self.cid
                super().cleanup()

    # run_one_instance takes its workspace class from its module namespace.
    # This entry point runs serially in a dedicated process, never in the upstream worker pool.
    previous = orchestrator.SWEBenchWorkspace
    require(previous is SWEBenchWorkspace, "Unexpected workspace override")
    try:
        orchestrator.SWEBenchWorkspace = GuardedWorkspace
        result = orchestrator.run_one_instance(instance, adapter, MODEL, run_id, setup_gitignore=multilingual)
    finally:
        orchestrator.SWEBenchWorkspace = previous
    require((root / "capture.json").is_file(), "No confirmed patch. Preserve this workspace and stop.")
    proof = checkpoint(root, iid, base)
    require(result.patch_empty is proof["empty"], "Upstream patch status differs from checkpoint")
    return result
