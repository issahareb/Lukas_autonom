# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""A guarded, serial Claw-SWE run. No model is reachable from prepare, status or recover."""
import argparse
import fcntl
from contextlib import contextmanager
from functools import partial
import secrets
import os
from pathlib import Path
import re
import subprocess
import sys

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from first_pass import bind_submission, verification
import run_receipts
from grader_probe import DATASETS, confirm_runtime, daemon_key
from host_capacity import GIB, available, inspect_capacity, local_daemon
from guarded_infer import MODEL, EFFORT, TIMEOUT, TURNS, container_state, control, require_idle, run_once
from pilot import (LOCK, SPLITS, account, audit, compare_restored, compare_totals, grade,
                   inspect_task, ledger, lines, selected, verify_worker_usage)
from sealed_patch import Problem, capture, checkpoint, encode, parse, read_bytes, read_json, require, safe_write, sha

HERE = Path(__file__).resolve().parent
API = "https://openrouter.ai/api/v1"


def allowed_env(source, *, inference=False):
    """Whitelist the runtime. Neither Docker nor the grading child receives the model key."""
    permitted = ("PATH", "HOME", "LANG", "TMPDIR", "HF_HOME", "HF_DATASETS_CACHE", "HF_HUB_CACHE",
                 "SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "DOCKER_HOST", "DOCKER_CONFIG", "XDG_RUNTIME_DIR")
    env = {k: source[k] for k in permitted if k in source}
    env.update(DOCKER_HOST=local_daemon(source), SWE_NETWORK_WHITELIST="off", LUKAS_CONTAINER_NETZ="0",
               HF_DATASETS_OFFLINE="1", HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
               PYTHONDONTWRITEBYTECODE="1", PYTHONUTF8="1", TOKENIZERS_PARALLELISM="false")
    if inference:
        keys = {source.get(k) for k in ("OPENROUTER_API_KEY", "LUKAS_LOCAL_API_KEY") if source.get(k)}
        require(len(keys) == 1 and source.get("LUKAS_MODEL_CODE", MODEL) == MODEL and
                source.get("LUKAS_SWE_REASONING_EFFORT", EFFORT) == EFFORT and
                all(source.get(key, API).rstrip("/") == API for key in ("LUKAS_LOCAL_BASE_URL", "OPENROUTER_BASE_URL")),
                "Missing key or ambiguous model, effort or endpoint")
        env.update(LUKAS_LOCAL_API_KEY=keys.pop(), LUKAS_LOCAL_BASE_URL=API, LUKAS_MODEL_CODE=MODEL,
                   LUKAS_SWE_REASONING_EFFORT=EFFORT, CLAW_SINGLE_PASS="1")
    return env


def confirm_image(first, second):
    require(first.get("Id") == second.get("Id") and re.fullmatch("sha256:[0-9a-f]{64}", first["Id"]),
            "Inference and evaluation image digests differ")
    for item in (first, second):
        require(item["Architecture"] == "amd64" and item["Os"] == "linux" and
                not item["Config"].get("Volumes"), "Unsupported image platform or anonymous volume")
    return first["Id"]


def choose(task, report):
    require(not task.is_symlink() and not report.is_symlink(), "Invalid task or report link")
    if not task.exists() and not report.exists():
        return "new"
    if not (task / "dispatch.json").is_file():
        return "inspect"
    if (task / "capture.json").is_file() and (task / "worker.json").is_file():
        if (report / "report.json").is_file():
            return "verify_only"
        if (task / "grading.json").is_file() and (report / "test_output.txt").is_file():
            return "restore_only"
        if not (task / "grading.json").exists() and not report.exists():
            return "grade_only"
    if (task / "worker.json").is_file() and not (task / "capture.json").exists() and not report.exists():
        return "collect_only"
    return "inspect"


def use_inference(action, state):
    return action == "continue" and state == "new"


def act(state, action, start, collect, evaluate, recover):
    if use_inference(action, state):
        start()
    elif state == "collect_only":
        collect()
    elif state == "grade_only":
        evaluate()
    elif state == "restore_only":
        recover()
    elif state != "verify_only":
        raise Problem("Ambiguous or unstarted task. No automatic dispatch.")


def run_command(command, *, timeout=60, job=None, cwd=None, env=None):
    completed = subprocess.run(command, input=None if job is None else encode(job),
                               capture_output=True, timeout=timeout, cwd=cwd,
                               env=allowed_env(os.environ) if env is None else env, check=False)
    require(completed.returncode == 0, "Check failed: " + Path(command[0]).name +
            " " + str(command[1])[:40] + " (exit " + str(completed.returncode) + ")")
    return completed.stdout


def docker(*args, timeout=60):
    return run_command(["docker", *args], timeout=timeout)


def capacity(bench, work):
    return inspect_capacity(bench, work, parse(docker("info", "--format", "{{json .}}")))


def check_image(iid, contract, *, probe):
    from claw_swebench.config import instance_id_to_image, instance_id_to_image_sweagent
    local = instance_id_to_image(iid)
    remote = instance_id_to_image_sweagent(iid)
    require(remote == contract["image"], "Namespace mismatch")
    left, right = parse(docker("image", "inspect", local, remote))
    image = confirm_image(left, right)
    if probe:
        # Never pass a host path, key, credential or shared network into a test image.
        script = ('set -eu; cd /testbed; command -v git; command -v file; timeout -k 1s 2s bash -c ":"; '
                  'git cat-file -e "$1^{commit}"; test -w .; test -w .git; '
                  'git diff --no-color --cached "$1" --stat >/dev/null; '
                  'v=/tmp/lukas-write-$$; printf check >"$v"; test "$(cat "$v")" = check')
        docker("run", "--rm", "--network", "none", "--memory", "8g", "--memory-swap", "8g",
               "--pids-limit", "300", "--entrypoint", "bash", image, "-c", script, "_",
               contract["base_commit"], timeout=120)
    return image


def upstream(bench):
    expected = {**LOCK["sha256"], **LOCK["installed"]}
    for name, digest in expected.items():
        require(sha(read_bytes(bench / name, bench)) == digest, "Changed upstream file " + name)
    expected_source = set(k for k in expected if k.startswith("claw_swebench/")) | {"claw_swebench/claws/lukas.py"}
    require({p.relative_to(bench).as_posix() for p in (bench / "claw_swebench").rglob("*.py")} == expected_source,
            "Unexpected or missing upstream module")
    for target, source in (("claw_swebench/claws/lukas.py", HERE / "lukas.py"),
                           ("lukas/lukas-coder.mjs", HERE.parent / "dist/lukas-coder.mjs")):
        data = read_bytes(bench / target, bench)
        require(data and data == read_bytes(source), "Reinstall the adapter from the intended checkout")
        expected[target] = sha(data)
    node = run_command(["node", "--version"]).decode().strip()
    require(int(node.split(".")[0][1:]) >= 22, "Use Node 22 or later")
    require(sys.flags.isolated and not sys.flags.optimize and sys.version_info >= (3, 11),
            "Use the runner's python -I -B without optimization")
    sys.path.insert(0, str(bench))
    return {"upstream": LOCK["commit"], "installed": expected, "node": node, "python": sys.version.split()[0],
            "protocol": {file.name: sha(file.read_bytes()) for file in HERE.glob("*.py")}}


def grader(python, work, mode, job):
    if mode in ("prepare", "check", "grade"):
        job = dict(job, daemon=daemon_key(parse(docker("info", "--format", "{{json .}}"))))
    raw = run_command([str(python), "-I", "-B", str(HERE / "grader_probe.py"), mode],
                      job=job, cwd=work, timeout=3600 if mode == "prepare" else 2400)
    reports = [parse(line[13:]) for line in raw.splitlines() if line.startswith(b"LUKAS-GRADER ")]
    require(len(reports) == 1 and reports[0].get("grader") == LOCK["graderHarnessTree"], "Wrong grader receipt")
    return reports[0]


def confirmed_prediction(task, contract, run, instance):
    """The immutable capture remains authoritative even during an append interruption."""
    iid, base = instance["instance_id"], instance["base_commit"]
    source = read_json(task / "intent.json", task)
    dispatch = read_json(task / "dispatch.json", task)
    require(source["run_id"] == dispatch["run_id"] == run and source["instance_id"] == dispatch["instance_id"] == iid
            and source["base_commit"] == dispatch["base_commit"] == base and source["image"] == contract["image_id"]
            and source["model"] == MODEL and source["effort"] == EFFORT and source["synthetic"] is False
            and dispatch["prompt_sha256"] == sha(read_bytes(task / "prompt.txt", task)), "Foreign task evidence")
    stable = checkpoint(task, iid, base)
    from claw_swebench.patch import clean_patch, is_empty_patch
    from claw_swebench.prediction import format_prediction
    require(clean_patch(stable["raw"]) == stable["cleaned"] and
            is_empty_patch(stable["cleaned"]) is stable["empty"], "Saved patch differs from upstream cleaning")
    prediction = format_prediction(iid, stable["cleaned"], MODEL)
    original = task.parent / "predictions.jsonl"
    if original.is_file():
        ids = read_json(task.parent / "contract.json")["ids"]
        previous = ledger(read_bytes(original, task.parent), ids).get(iid)
        require(previous is None or previous == prediction, "Original prediction changed")
    path = task / "git.patch"
    if path.exists():
        require(read_bytes(path, task) == (b"" if stable["empty"] else stable["cleaned"].encode()),
                "Submitted patch changed")
    return prediction, stable["empty"]


def confirm_empty(worker):
    require(type(worker["exit_code"]) is int and worker["exit_code"] == 0 and
            worker["finish"] == "stop" and worker["success"] is True and worker["timeout"] is False,
            "An incident prevented reliable patch collection. No repeat permitted.")


def completed_workspace(task, contract, source, run):
    """No live filesystem access without the original successful exit and its independent records."""
    iid, base = contract["instance_id"], contract["base_commit"]
    worker = read_json(task / "worker.json", task)
    result = read_json(task / "lukas/result.json", task)
    dispatch = read_json(task / "dispatch.json", task)
    confirm_empty(worker)
    require(source["run_id"] == dispatch["run_id"] == run and
            source["model"] == MODEL and source["effort"] == result["reasoningEffort"] == EFFORT and
            dispatch["base_commit"] == base and dispatch["instance_id"] == iid and
            dispatch["prompt_sha256"] == contract["rendered_sha256"] == sha(read_bytes(task / "prompt.txt", task)) and
            result["finish"] == "stop", "Cannot confirm the original worker exit")
    verify_worker_usage({k: read_bytes(task / k, task)
                         for k in ("lukas/usage.jsonl", "lukas/transcript.jsonl")}, worker, result)


def collect_only(task, contract, *, idle_run=None):
    """Use a stopped container by default. An idle keeper requires explicit consent."""
    from claw_swebench.patch import clean_patch, is_empty_patch
    from claw_swebench.workspace import SWEBenchWorkspace
    source = read_json(task / "intent.json", task)
    owner = read_json(task / "container.json", task)["id"]
    name, image = source["container"], source["image"]
    require(source["synthetic"] is False and source["instance_id"] == contract["instance_id"]
            and source["base_commit"] == contract["base_commit"] and image == contract["image_id"],
            "Unexpected workspace identity")
    cid, running = container_state(name, image, owner)
    require(owner == cid and (task / "worker.json").is_file(), "Cannot confirm worker identity")
    proxy = type("Collector", (), {"container_name": cid})()

    def execute(cmd, timeout=300):
        if running:
            require_idle(name, image, owner)
        result = SWEBenchWorkspace.run_in_container(proxy, cmd, timeout=timeout)
        if running:
            require_idle(name, image, owner)
        return result

    if running:
        require(idle_run, "A running workspace needs explicit idle collection and a confirmed worker exit")
        completed_workspace(task, contract, source, idle_run)
        require_idle(name, image, owner)
    else:
        control("start", name, image, owner)
    try:
        capture(task, contract["instance_id"], contract["base_commit"], SWEBenchWorkspace.get_git_diff,
                execute, clean_patch, is_empty_patch, idle_collection=running)
    finally:
        if not running:
            control("stop", name, image, owner)


def load_inputs(split, ids):
    from claw_swebench.dataset import load_instances
    records = load_instances(dataset_name=DATASETS[split], split="test", instance_ids=ids)
    by_id = {r["instance_id"]: r for r in records}
    require(len(records) == len(ids) and set(by_id) == set(ids), "Missing, duplicate or wrong dataset record")
    for iid in ids:
        require(re.fullmatch(r"[a-f0-9]{40}", by_id[iid]["base_commit"]) and
                by_id[iid]["problem_statement"].strip(), "Missing prompt or base commit")
    # The pinned prompt uses only these fields. Do not retain solutions, evaluator
    # targets or other dataset fields in the object handed to the adapter.
    return {iid: {key:by_id[iid][key] for key in ("instance_id", "base_commit", "problem_statement")}
            for iid in ids}


def validate_instance(instance, task):
    require(instance["instance_id"] == task["instance_id"] and instance["base_commit"] == task["base_commit"]
            and sha(instance["problem_statement"].encode()) == task["prompt_sha256"], "Input record changed")


def check_spec_bytes(specdir, task):
    path = specdir / (task["instance_id"] + ".json")
    require(sha(read_bytes(path, specdir)) == task["spec_sha256"], "Grading specification changed before dispatch")


def check_runtime(plan, tasks, specdir, python, work):
    result = grader(python, work, "check", {"specs": str(specdir), "tasks": tasks, "run": plan["run"]})
    require(result["checked"] == sha(encode(tasks)), "Incomplete grader preflight")
    confirm_runtime(result, tasks, plan["runtime"])


def check_inputs(plan, records, specdir, python, work):
    """Check all prompts and offline grader inputs before the first billable attempt."""
    from claw_swebench.prompt import build_prompt
    for iid, task in plan["tasks"].items():
        validate_instance(records[iid], task)
        require(sha(build_prompt(records[iid]).encode()) == task["rendered_sha256"], "Rendered prompt drift")
    check_runtime(plan, plan["tasks"], specdir, python, work)


def check_slot(root, work, plan, iid):
    """Apply the same checks as the final archive before advancing the cursor."""
    def original(name):
        path = root / name
        if path.exists() or path.is_symlink():
            return ledger(read_bytes(path, root), plan["ids"]).get(iid)
    run = plan["run"]
    row = inspect_task(iid, run, root / iid, work / "logs/run_evaluation" / run,
                       original("state.jsonl"), original("predictions.jsonl"), False, lambda *_:None, plan)
    require(row["status"] in ("resolved", "unresolved", "empty_patch") and row.get("missing") == []
            and "incident" not in row, "Unverified first result. Preserve evidence and pause before another charge.")
    return row["status"]


@contextmanager
def lock_run(root, work, preparing):
    """Serialize fixed and historical entry points before either can select a task."""
    directory = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(directory, fcntl.LOCK_EX | fcntl.LOCK_NB)
        require(not run_receipts.exists(work / (".shell-pass-" + root.name)) and
                not any(run_receipts.exists(root / name) for name in (".shell-pass", ".historical-run")),
                "Shell run ID cannot be reused")
        if preparing:
            require(all(entry.name == ".guard.lock" for entry in root.iterdir()),
                    "Existing artifacts. Keep the original run ID and evidence together.")
        fd = os.open(root / ".guard.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "r+b"):
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            yield
    finally:
        os.close(directory)


def prepare(bench, work, python, root, common, specdir, records):
    contract_path = root / "contract.json"
    run_receipts.unused(specdir)
    require(not contract_path.exists() and not any((root / iid).exists() for iid in common["ids"]),
            "Existing plan or worker evidence. Use the same frozen plan for continuation.")
    capacity(bench, work)
    specdir.mkdir(mode=0o700, exist_ok=True)
    require(not specdir.is_symlink(), "Invalid grading directory")
    result = grader(python, work, "prepare", {"specs": str(specdir), "ids": common["ids"],
                                             "split": common["split"], "run": common["run"]})
    for iid in common["ids"]:
        task = result["tasks"][iid]
        validate_instance(records[iid], task)
        task["image_id"] = check_image(iid, task, probe=True)
        task["grader"] = result["grader"]
        task["evidence_version"] = 2
        from claw_swebench.prompt import build_prompt
        task["rendered_sha256"] = sha(build_prompt(records[iid]).encode())
    confirm_runtime(result, result["tasks"], result["runtime"])
    plan = {**common, "tasks": result["tasks"], "runtime": result["runtime"],
            "preparation": secrets.token_hex(32)}
    run_receipts.bind(specdir, sha(encode(plan)))
    safe_write(contract_path, encode(plan))
    print("Preflight passed. No model calls. Prepared", len(plan["ids"]), "tasks.")
    print("Frozen plan SHA-256", sha(encode(plan)))


def execute_task(*, action, root, work, python, run, specdir, selection, instance, task, key,
                 runtime=None, plan_sha256=None, invoke=run_once, collector=collect_only, call_grader=grader):
    iid = task["instance_id"]
    folder = root / iid
    report = work / "logs/run_evaluation" / run / MODEL.replace("/", "__") / iid
    require(report.resolve().is_relative_to(work.resolve()), "Unsafe report path")
    if plan_sha256 is not None:
        run_receipts.check_plan(specdir, plan_sha256)
        run_receipts.check_task(specdir, plan_sha256, folder)
    started = False

    def begin():
        nonlocal started
        capacity(root, work)
        require(check_image(iid, task, probe=False) == task["image_id"], "Image drift")
        require(bool(key), "No model key")
        # No worker after an existing state/prediction, even if an artifact folder was lost.
        for item in ("state.jsonl", "predictions.jsonl"):
            path = root / item
            if path.exists() or path.is_symlink():
                require(iid not in ledger(read_bytes(path, root), selection), "Orphaned prior effort")
        if task.get("evidence_version") == 2:
            from claw_swebench.prompt import build_prompt
            require(sha(build_prompt(instance).encode()) == task["rendered_sha256"], "Rendered prompt drift")
        check_spec_bytes(specdir, task)
        started = True
        invoke(instance, run, task["image_id"], task["split"] == "multilingual", credential=key,
               reserve_dispatch=partial(run_receipts.reserve, specdir, plan_sha256, folder, "dispatch"))

    def verify():
        pred, empty = confirmed_prediction(folder, task, run, instance)
        if empty:
            confirm_empty(read_json(folder / "worker.json", folder))
        if task.get("evidence_version") == 2:
            def original(name):
                path = root / name
                if path.exists() or path.is_symlink():
                    return ledger(read_bytes(path, root), selection).get(iid)
            receipt = bind_submission(iid, run, task, folder, original("state.jsonl"), original("predictions.jsonl"))
            require(receipt["prediction"] == pred, "Capture and first submission differ")
        if empty:
            require(not report.exists() and not (folder / "grading.json").exists(), "Unexpected empty patch grade")
            worker = read_json(folder / "worker.json", folder)
            compare_totals(worker["usage"], account(lines(read_bytes(folder / "lukas/usage.jsonl", folder))))
            return None
        expected = dict(task, patch_sha256=sha(pred["model_patch"].encode()))
        return {"specs": str(specdir), "directory": str(report), "prediction": pred, "expected": expected,
                "run": run}

    def evaluate():
        job = verify()
        if job is None:
            return
        # No first-grading marker if storage or process capacity was lost
        # while the agent was working. The sealed patch remains gradeable.
        capacity(root, work)
        require(check_image(iid, task, probe=False) == task["image_id"], "Changed grading image")
        job.update(runtime=runtime, marker=str(folder / "grading.json"), plan_sha256=plan_sha256)
        try:
            call_grader(python, work, "grade", job)
        except (Problem, subprocess.TimeoutExpired):
            if choose(folder, report) not in ("restore_only", "verify_only"):
                raise

    def recover():
        job = verify()
        require(read_json(folder / "grading.json", folder) == job["expected"], "Grading attempt changed")
        call_grader(python, work, "recover", job)

    used = set()
    while True:
        state = choose(folder, report)
        require(state not in used, "No transition after " + state + ". Inspect original evidence.")
        used.add(state)
        if state == "grade_only" and checkpoint(folder, iid, instance["base_commit"])["empty"]:
            require(verify() is None, "Patch state changed during verification")
            print(iid, "empty_patch", "new" if started else "preserved", flush=True)
            return started
        if state == "verify_only":
            job = verify()
            require(read_json(folder / "grading.json", folder) == job["expected"], "Conflicting first attempt")
            require(sha(read_bytes(report / "patch.diff", report)) == job["expected"]["patch_sha256"] and
                    sha(read_bytes(report / "eval.sh", report)) == task["script_sha256"], "Unexpected graded input")
            if task.get("evidence_version") == 2 and not (report / "verified.json").exists():
                call_grader(python, work, "verify", job)
            evidence = {k:read_bytes(report / k, report)
                        for k in ("patch.diff", "eval.sh", "test_output.txt", "report.json")}
            if task.get("evidence_version") == 2:
                require(read_bytes(report / "verified.json", report) == encode(verification(job["expected"], evidence)),
                        "Original grading evidence changed. Keep the report and halt.")
            verdict = grade(parse(evidence["report.json"]), iid, evidence["test_output.txt"], False)
            worker = read_json(folder / "worker.json", folder)
            usage = account(lines(read_bytes(folder / "lukas/usage.jsonl", folder)))
            compare_totals(worker["usage"], usage)
            print(iid, verdict, "new" if started else "preserved", flush=True)
            require(worker["exit_code"] == 0 and worker["finish"] not in (
                "billing_blocked", "access_blocked", "model_error", "patch_error", "timeout", "evidence_error"),
                "Worker incident. Retain the verdict and pause before another charge.")
            if usage["unpriced"] or usage["unmeasured"]:
                print(iid, "Usage information incomplete. Exclude cost claims.", flush=True)
            return started
        act(state, action, begin, lambda: collector(folder, task), evaluate, recover)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["prepare", "continue", "recover"])
    parser.add_argument("run")
    parser.add_argument("--split", choices=SPLITS, default="verified")
    parser.add_argument("--max-new", type=int, default=0, help="Positive bound for new paid tasks, continue only")
    parser.add_argument("--plan-sha256")
    parser.add_argument("--restored-from", nargs=2, metavar=("ARCHIVE", "SHA256"),
                        help="After a restore, require a byte-for-byte match to the latest external snapshot")
    parser.add_argument("--collect-idle", action="store_true",
                        help="Recover only. Also collect from confirmed idle keepers after a clean worker exit.")
    args = parser.parse_args()
    require(not args.collect_idle or args.action == "recover", "Idle collection requires recover")
    require(not args.restored_from or args.action != "prepare", "Cannot prepare over a restored run")
    require(sys.flags.isolated and not sys.flags.optimize, "Use python -I -B")
    require(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,80}", args.run) and args.run != "synthetic-pilot",
            "Invalid run identifier")
    require(0 < args.max_new <= 300 if args.action == "continue" else args.max_new == 0,
            "Only continue accepts and requires --max-new in the range 1 to 300")
    os.umask(0o077)
    bench = Path(os.environ["CLAW_BENCH"]).resolve(strict=True)
    work = Path(os.environ["SWEBENCH_WORK_DIR"]).resolve(strict=True)
    python = Path(os.environ["SWEBENCH_VENV"]).resolve(strict=True) / "bin/python"
    require(python.is_file() and bench != work, "Separate grading directory or interpreter missing")
    worker = allowed_env(os.environ, inference=True) if args.action == "continue" else {}
    clean = allowed_env(os.environ)
    os.environ.clear()
    os.environ.update(clean)
    installed = upstream(bench)
    ids, _ = selected(bench, args.split)
    common = dict(version=1, ids=ids, run=args.run, split=args.split, model=MODEL, effort=EFFORT,
                  timeout=TIMEOUT, turns=TURNS, **installed)
    root = bench / "artifacts" / args.run
    specdir = work / (".frozen-" + args.run)
    require(not (bench / "artifacts").is_symlink() and not root.is_symlink() and not specdir.is_symlink(),
            "Invalid task or grading directory")
    if args.action == "prepare":
        require(not run_receipts.exists(work / "logs/run_evaluation" / args.run), "Existing evaluations")
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
    require(root.is_dir(), "Prepare the selected run before use")
    with lock_run(root, work, args.action == "prepare"):
        if args.action == "prepare":
            prepare(bench, work, python, root, common, specdir, load_inputs(args.split, ids))
            return
        raw = read_bytes(root / "contract.json", root)
        require(sha(raw) == args.plan_sha256, "Supply the original --plan-sha256")
        plan = parse(raw)
        require(all(plan.get(key) == value for key, value in common.items()) and
                set(plan["tasks"]) == set(ids), "Runtime, task list, runner or adapter changed")
        # A partial restore must stop the entire batch before any new work,
        # even when the missing evidence belongs to a later slot.
        run_receipts.check_plan(specdir, args.plan_sha256)
        for iid in ids:
            run_receipts.check_task(specdir, args.plan_sha256, root / iid)
        if args.restored_from:
            filename, checksum = args.restored_from
            compare_restored(Path(filename), checksum, bench, work, args.run, args.split, False, args.plan_sha256)
        records = load_inputs(args.split, ids) if args.action == "continue" else {}
        if args.action == "continue":
            check_inputs(plan, records, specdir, python, work)
        collector = partial(collect_only, idle_run=args.run) if args.collect_idle else collect_only
        new = 0
        for iid in ids:
            task = dict(plan["tasks"][iid], split=args.split)
            record = records.get(iid, task)
            if args.action == "continue":
                validate_instance(record, task)
            report = work / "logs/run_evaluation" / args.run / MODEL.replace("/", "__") / iid
            if choose(root / iid, report) == "new":
                if new >= args.max_new:
                    if args.action == "recover":
                        continue
                    break
                # The full check covers the first slot. Recovery or grading
                # an earlier one can take long enough to lose SDK access.
                if iid != ids[0]:
                    check_runtime(plan, {iid: plan["tasks"][iid]}, specdir, python, work)
            try:
                new += int(execute_task(action=args.action, root=root, work=work, python=python, run=args.run,
                    specdir=specdir, selection=ids, instance=record, task=task, plan_sha256=args.plan_sha256,
                    key=worker.get("LUKAS_LOCAL_API_KEY"), runtime=plan["runtime"], collector=collector))
                run_receipts.check_task(specdir, args.plan_sha256, root / iid)
                check_slot(root, work, plan, iid)
            except (OSError, ValueError, subprocess.SubprocessError):
                print("Paused at", iid, "without repeating the task.", file=sys.stderr)
                raise
        status = audit(bench, work, args.run, args.split, False, lambda *_: None, args.plan_sha256)
        print("New dispatches", new, "graded", status["graded"], "of", status["expected"], status["status"])


if __name__ == "__main__":
    try:
        main()
    except (OSError, KeyError, ValueError, TypeError, subprocess.SubprocessError) as exc:
        sys.exit(str(exc) if isinstance(exc, Problem) else "Preflight or runner blocked. Check local files and dependencies.")
