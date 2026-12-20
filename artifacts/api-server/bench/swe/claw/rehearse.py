# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Rehearse the fixed pilot on toy inputs. Never open a socket, Docker or a real task."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
from types import SimpleNamespace
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
RUN = "synthetic-pilot"
MODEL = "local:deepseek/deepseek-v4.1-flash"
MARKER = "offline-fixture"


def checked(condition, detail):
    if not condition:
        raise ValueError(detail)


def copy_pinned(source, dest):
    lock = json.loads((HERE / "upstream.lock.json").read_text())
    for name, digest in lock["sha256"].items():
        path = source / name
        checked(path.is_file() and not path.is_symlink() and path.resolve().is_relative_to(source.resolve()),
                f"Missing pinned file {name}")
        data = path.read_bytes()
        checked(hashlib.sha256(data).hexdigest() == digest, f"Unexpected upstream {name}")
        (dest / name).parent.mkdir(exist_ok=True, parents=True)
        (dest / name).write_bytes(data)
    return lock


def run(cmd, cwd, required=True):
    result = subprocess.run(cmd, check=False, capture_output=True, timeout=30, cwd=cwd,
                            encoding="utf-8", env={"PATH": os.environ["PATH"], "LANG": "C.UTF-8",
                                                  "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull})
    if required:
        checked(not result.returncode, "Failed offline fixture step " + str(cmd[0]))
    return result


def line(path, data):
    with path.open("a", encoding="utf-8") as f:
        f.write(json.dumps(data, sort_keys=True) + "\n")


def simulate(bench, work, iid, index, multilingual=False):
    from guarded_infer import run_once
    from sealed_patch import checkpoint
    from claw_swebench.workspace import ExecResult

    artifacts = bench / "artifacts" / RUN
    task = artifacts / iid
    repo = task / "toy"
    repo.mkdir(parents=True)
    (task / ".synthetic").write_text(MARKER)
    before = "def number():\n    # Café\n    return -1\n"
    test = ("import unittest, calc\nclass Check(unittest.TestCase):\n"
            f"    def test_exact(self): self.assertEqual(calc.number(),{index})\n")
    for folder in (repo, task / "judge"):
        folder.mkdir(exist_ok=True)
        (folder / "calc.py").write_text(before, encoding="utf-8")
        (folder / "test_calc.py").write_text(test)
    run(["git", "init", "--quiet"], repo)
    run(["git", "add", "calc.py", "test_calc.py"], repo)
    run(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
         "commit", "-qm", "Synthetic input"], repo)
    base = run(["git", "rev-parse", "HEAD"], repo).stdout.strip()
    cmd = [sys.executable, "-B", "-m", "unittest", "-q", "test_calc"]
    checked(run(cmd, task / "judge", False).returncode == 1, "Negative control did not fail")
    env = dict(PATH=os.environ["PATH"], LANG="C.UTF-8", LUKAS_FIXTURE="claw-swe-offline-v1",
               CLAW_SINGLE_PASS="1", FIXTURE_ROOT=str(repo), FIXTURE_INDEX=str(index), FIXTURE_PYTHON=sys.executable,
               SWE_NETWORK_WHITELIST="off", LUKAS_CONTAINER_NETZ="0",
               LUKAS_SWE_WIEDERHOL_MS="0", NODE_DISABLE_COMPILE_CACHE="1",
               LUKAS_LOCAL_BASE_URL="https://openrouter.ai/api/v1",
               NODE_OPTIONS="--import=" + (HERE / "offline-transport.mjs").as_uri())
    # Recreate the historical process limit failure before each of the three
    # collector commands, on different tasks. The agent must never be relaunched.
    failures, recoveries = [], []
    def local(command, timeout=None):
        slot = 1 if command.endswith("git add -A") else 2 if "for f in" in command else 3
        if not failures and index < 3 and slot == index + 1:
            failures.append(slot)
            return ExecResult("", "unable to start container process: resource temporarily unavailable", 126)
        if command == "cd /testbed && git add -A":
            r = run(["git", "add", "-A"], repo)
        elif command.startswith("cd /testbed && for f in "):
            checked({p.name for p in repo.iterdir()} == {".git", "calc.py", "test_calc.py"}, "Unexpected file")
            return ExecResult("", "", 0)
        elif command == "cd /testbed && git diff --no-color --cached " + base:
            r = run(["git", "diff", "--no-color", "--cached", base], repo)
        else:
            raise ValueError("Unexpected patch collector command")
        return ExecResult(r.stdout, r.stderr, r.returncode)
    toy = SimpleNamespace(name="probe-" + str(index), run=local, recover=lambda: recoveries.append(1))
    with patch.dict(os.environ, env, clear=True):
        record = run_once(dict(instance_id=iid, base_commit=base,
                          problem_statement="Set number() to the fixture index and run the test."),
                          RUN, "toy", multilingual, toy=toy)
    checked(record.state.value == "patch_collected", f"{iid}: synthetic worker failed")
    proof = checkpoint(task, iid, base)
    delta = (task / "git.patch").read_text()
    checked(delta == proof["cleaned"] and not proof["empty"] and delta.startswith("diff --git a/calc.py b/calc.py\n") and
            delta.count("diff --git ") == 1, "Missing or unexpected patch")
    checked(len(recoveries) == proof["recovered_commands"] == int(index < 3), "Unrecovered Git command")
    checked(json.loads((task / "worker.json").read_text())["success"], "Worker did not finish")
    judge = task / "judge"
    # Keep git apply rooted here even when the fixture lives inside another checkout.
    run(["git", "init", "--quiet"], judge)
    run(["git", "apply", "--check", str(task / "git.patch")], judge)
    run(["git", "apply", str(task / "git.patch")], judge)
    checked((judge / "calc.py").read_text(encoding="utf-8") == before.replace("return -1", f"return {index}"),
            "Incorrect synthetic implementation")
    checked((judge / "test_calc.py").read_text() == test, "Changed evaluator")
    test_result = run(cmd, judge)
    log = work / "logs/run_evaluation" / RUN / "synthetic" / iid
    log.mkdir(parents=True)
    (log / "test_output.txt").write_text("SYNTHETIC ONLY\n" + test_result.stdout + test_result.stderr)
    line(log / "report.json", {iid: dict(resolved=True, synthetic=True, patch_successfully_applied=True)})
    records = [json.loads(row) for row in (task / "transport.jsonl").read_text().splitlines()]
    calls = [r for r in records if r.get("mock")]
    checked(len(calls) == 3 and all(c["effort"] == "xhigh" for c in calls), "Wrong model request count or effort")
    checked(any(r.get("command", "").startswith("python3 -B -m unittest") for r in records), "No agent test")
    costs = [json.loads(row) for row in (task / "lukas/usage.jsonl").read_text().splitlines()]
    checked(len(costs) == len(calls) and all(c["frame"] == dict(model=MODEL[6:], effort="xhigh") and
            c["costUsd"] == 0.000012345 for c in costs), "Request or price receipt mismatch")
    return len(calls)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("upstream", type=Path, help="Unmodified pinned checkout")
    parser.add_argument("destination", type=Path, help="New private output directory")
    parser.add_argument("--split", choices=("verified","multilingual"), default="verified")
    parser.add_argument("--probe", action="store_true", help="One synthetic task for diagnostics")
    args = parser.parse_args()
    if sys.flags.optimize:
        parser.error("Use a non-optimized Python interpreter")
    os.umask(0o077)
    start = time.monotonic()
    root = args.destination.resolve()
    root.mkdir(mode=0o700)
    bench = root / "reference"
    work = root / "work"
    lock = copy_pinned(args.upstream.resolve(), bench)
    env = {k: os.environ[k] for k in ("PATH","TMPDIR","LANG","HOME") if k in os.environ}
    env.update(PYTHONDONTWRITEBYTECODE="1", NODE_DISABLE_COMPILE_CACHE="1")
    subprocess.run(["bash", str(HERE / "install.sh"), str(bench)], env=env, check=True, timeout=120)
    sys.path.insert(0, str(bench))
    from pilot import selected as verified_ids
    tasks, _ = verified_ids(bench, args.split)
    selected = tasks[:1] if args.probe else tasks
    requests = 0
    for index, iid in enumerate(selected):
        requests += simulate(bench, work, iid, index, args.split == "multilingual")
        if (index + 1) % 10 == 0:
            print("Synthetic adapter slots", index + 1, flush=True)
    summary = dict(purpose="synthetic plumbing only", upstream=lock["commit"], officialTasksRun=0,
                   split=args.split, checkedSlots=len(selected), syntheticRequests=requests, paidRequests=0,
                   grader="local toy tests", dockerUsed=False, elapsedSeconds=round(time.monotonic()-start, 3))
    line(root / "rehearsal.json", summary)
    print(json.dumps(summary, sort_keys=True))


if __name__ == "__main__":
    main()
