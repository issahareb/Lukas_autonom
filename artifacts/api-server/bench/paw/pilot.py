# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Two reviewed offline tasks. Never load arbitrary graders from a checkout."""
import fcntl
import json
import shutil
import tempfile
import os
from pathlib import Path
import subprocess
import sys
import time

from database import database
from local_model import local_model, MODEL, WEIGHTS
from manifest import tasks, REV
from prepare import inspect_task, write_checkpoint
from stage import dataset, digest, fingerprint, load, workspace

from isolated import DOCKER, IMAGE, grade

ROOT = Path(__file__).resolve().parents[4]
TASKS = {
    "T033": "25e5826db387035fd9bd5a967e272a370e2077cf7f17bfd85e3ca1169cc37d0d",
    "T054": "fee2a68b3af20a2d1f155a16e36fa7b916e39254c47d70fef9e80c5392248bef",
}


def transcript(prompt, trace):
    def text(content):
        return dict(type="text", text=content)

    events = [dict(type="message", message=dict(role="user", content=[text(prompt)]))]
    for model, result in zip(trace["models"], trace["rounds"], strict=True):
        blocks = [text(result["content"])] if result["content"] else []
        for call in result["calls"]:
            try:
                args = json.loads(call["arguments"])
            except ValueError:
                args = call["arguments"]
            blocks.append(dict(type="toolCall", id=call["id"], name=call["name"], arguments=args))
        provider, name = model.split(":", 1)
        events.append(dict(type="message", message=dict(role="assistant", content=blocks,
                           provider=provider, model=name, stopReason=result["finishReason"])))
        for call in result["calls"]:
            if "output" not in call:
                raise RuntimeError("Incomplete tool batch")
            events.append(dict(type="message", message=dict(role="toolResult", toolCallId=call["id"],
                               toolName=call["name"], isError=call["failed"], content=[text(call["output"])])))
    return events


def execute(root, timeout):
    model = "local:" + MODEL
    with database() as url, local_model() as endpoint:
        env = dict(PATH=os.environ["PATH"], HOME=str(root), DATABASE_URL=url, TZ="UTC",
                   LUKAS_MODEL_GENERAL=model, LUKAS_MODEL_FALLBACK_GENERAL=model,
                   LUKAS_MAX_TOOL_ROUNDS="6", LUKAS_TURN_TOKEN_BUDGET="20000",
                   PAW_TIMEOUT_MS=str((timeout - 5) * 1000), **endpoint)
        subprocess.run(["node", "--import", "tsx", Path(__file__).with_name("turn.ts"), root],
                       cwd=ROOT, timeout=timeout, env=env, check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    trace = json.loads((root / "trace.json").read_text())
    if not trace["models"] or set(trace["models"]) != {model}:
        raise RuntimeError("Model changed or missing")
    return trace


def run_identity():
    def git(*args):
        return subprocess.check_output(["git", *args], cwd=ROOT).decode().strip()

    if git("status", "--porcelain", "--", "artifacts/api-server", "lib", "package-lock.json"):
        raise RuntimeError("Commit runtime and adapter before measurement")
    image = subprocess.check_output(DOCKER + ["image", "inspect", "--format", "{{.Id}}", IMAGE])
    return dict(revision=REV, model="local:" + MODEL, tree=git("rev-parse", "HEAD^{tree}"), weights=WEIGHTS,
                server=digest(Path(os.environ["PAW_LLAMA_SERVER"])),
                postgres=digest(Path(os.environ["PAW_PG_BIN"]) / "postgres"),
                grader=image.decode().strip(), node=subprocess.check_output(["node", "-v"]).decode().strip())


def artifact_hash(root):
    if root.is_symlink() or not root.is_dir():
        raise ValueError("Invalid artifact directory")
    files = {}
    for entry in root.rglob("*"):
        if entry.is_symlink():
            raise ValueError("Unexpected symbolic link")
        if entry.is_file():
            files[str(entry.relative_to(root))] = digest(entry)
    return fingerprint(files)


def measure(repo, out):
    identity = run_identity()
    manifest = out / "run.json"
    if manifest.exists():
        if json.loads(manifest.read_text()) != identity:
            raise RuntimeError("Run configuration changed")
    else:
        if any(f.name != ".lock" for f in out.iterdir()):
            raise RuntimeError("Unknown output directory")
        write_checkpoint(manifest, identity)
    rows = {r["file_id"]: r for r in tasks(repo)}
    with dataset(repo) as (data, loader, backend):
        for key, checksum in TASKS.items():
            row = rows[key]
            if row["sha256"] != checksum or row["environment"] != "closed":
                raise ValueError("Unreviewed task version")
            task = load(row, data, loader)
            inputs = inspect_task(task, data / "assets", backend)
            saved = out / (key + ".artifacts")
            result = out / (key + ".json")
            if not saved.exists():
                if result.exists():
                    raise RuntimeError("Missing evidence")
                start = time.monotonic()
                with workspace(task, data / "assets", backend, inputs) as root:
                    trace = execute(root, row["timeout"])
                    with tempfile.TemporaryDirectory(dir=out) as tmp:
                        pending = Path(tmp) / "snapshot"
                        shutil.copytree(root / "files", pending / "files")
                        write_checkpoint(pending / "trace.json", trace)
                        meta = dict(task=key, sha256=checksum, inputs=inputs["inputs"],
                                    trace=digest(pending / "trace.json"),
                                    files=artifact_hash(pending / "files"),
                                    elapsed=round(time.monotonic() - start, 3))
                        write_checkpoint(pending / "meta.json", meta)
                        pending.rename(saved)
            meta = json.loads((saved / "meta.json").read_text())
            if (meta["task"] != key or meta["sha256"] != checksum or meta["inputs"] != inputs["inputs"]
                    or meta["files"] != artifact_hash(saved / "files")
                    or meta["trace"] != digest(saved / "trace.json")):
                raise RuntimeError("Task evidence changed")
            evidence = digest(saved / "meta.json")
            if result.exists():
                previous = json.loads(result.read_text())
                if previous.get("evidence") != evidence or previous.get("task") != key:
                    raise RuntimeError("Report and evidence differ")
                print(key, "resumed", flush=True)
                continue
            trace = json.loads((saved / "trace.json").read_text())
            start = time.monotonic()
            scores = grade(repo, key, saved / "files", transcript(task.prompt, trace))
            calls = [c for r in trace["rounds"] for c in r["calls"]]
            usage = [r.get("usage") for r in trace["rounds"]]
            measured = all(u and u.get("measured") for u in usage)
            report = dict(task=key, sha256=checksum, revision=REV, model="local:" + MODEL,
                          weights=WEIGHTS, rounds=len(trace["models"]), files=trace["files"],
                          tools=[c["name"] for c in calls], failed=sum(c["failed"] for c in calls),
                          usage={k: sum(u[k] for u in usage) for k in ("rein", "raus")} if measured else None,
                          evidence=evidence,
                          milliseconds=trace["ms"], checks=scores,
                          elapsed=round(meta["elapsed"] + time.monotonic() - start, 3))
            write_checkpoint(result, report)
            print(key, len(scores), "checks", flush=True)


def run(repo, out):
    out.mkdir(mode=0o700, parents=True, exist_ok=True)
    if out.is_symlink() or out.stat().st_uid != os.getuid() or out.stat().st_mode & 0o077:
        raise ValueError("Require private output directory")
    with (out / ".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        measure(repo, out)


if __name__ == "__main__":
    os.umask(0o077)
    run(Path(sys.argv[1]), Path(sys.argv[2]))
