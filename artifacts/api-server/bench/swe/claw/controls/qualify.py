# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Independent evaluator controls. Run only on an isolated evaluator outside all agent workspaces."""
import argparse
import contextlib
import fcntl
import json
import os
from pathlib import Path
import re
import sys
from collections import Counter

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from fixed import allowed_env, capacity
from grader_probe import DATASETS, frozen_spec, grader_digest, parse_output
from pilot import LOCK, SPLITS, grade
from sealed_patch import Problem, encode, parse, read_bytes, read_json, require, safe_write, sha

LABEL = "evaluator-control"
FILES = ("eval.sh", "patch.diff", "test_output.txt", "report.json")


def isolated(env):
    for name in ("OPENROUTER_API_KEY", "LUKAS_LOCAL_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY",
                 "HF_TOKEN", "NODE_OPTIONS", "GITHUB_TOKEN", "AWS_ACCESS_KEY_ID", "GROQ_API_KEY", "XAI_API_KEY"):
        require(not env.get(name), "Use a separate evaluator without provider or source credentials")
    return allowed_env(env)


def all_targets(report, iid, failing, stable):
    """Treat a missing target as a diagnostic even if the aggregate is positive."""
    result = report[iid]
    cases = result.get("tests_status", {})
    if not failing or result.get("resolved") is not True or result.get("patch_successfully_applied") is not True:
        return False
    for label, expected in (("FAIL_TO_PASS", failing), ("PASS_TO_PASS", stable)):
        row = cases.get(label, {})
        if row.get("failure") != [] or Counter(row.get("success", [])) != Counter(expected):
            return False
    return True


def fingerprint(directory):
    return {name:sha(read_bytes(directory / name, directory)) for name in FILES}


def check_outcome(iid, task, directory, patch_hash):
    raw = {name:read_bytes(directory / name, directory) for name in FILES}
    require(task["instance_id"] == iid and sha(raw["eval.sh"]) == task["script_sha256"] and
            sha(raw["patch.diff"]) == patch_hash, "Changed control inputs")
    return grade(parse(raw["report.json"]), iid, raw["test_output.txt"], False) == "resolved"


def inspect(root, digest, ids, tasks, maximum, run, verify):
    """Never use reference patches to answer tasks. Emit aggregate infrastructure status only."""
    require(len(ids) and len(ids) == len(set(ids)) and set(ids) == set(tasks) and
            all(re.fullmatch(r"[a-z0-9][a-z0-9_.-]*", k) for k in ids), "Invalid control list")
    require(0 <= maximum <= len(ids) and (not maximum or verify), "Invalid control limit")
    batch = "control-" + digest[:20]
    anchor = root / "plan.sha256"
    if anchor.exists() or anchor.is_symlink():
        require(read_bytes(anchor, root) == digest.encode(), "Different control plan")
    elif maximum:
        require(not any(p.name not in (".lock","operator.log") for p in root.iterdir()), "Use a fresh private destination")
        safe_write(anchor, digest.encode())
    else:
        require(not any(root.iterdir()), "Unidentified control directory")
    totals = dict(passed=0, blocked=0, missing=0)
    anchors = []
    started = 0
    for iid in ids:
        receipt = root / "evidence" / iid
        folder = root / "logs/run_evaluation" / batch / LABEL / iid
        for path in (receipt, folder):
            require(path.resolve() == path and path.is_relative_to(root), "Unexpected control path")
        task = tasks[iid]
        intent = encode(dict(plan=digest, instance_id=iid, contract=sha(encode(task)), label=LABEL))
        if not receipt.exists() and not folder.exists():
            if started >= maximum:
                totals["missing"] += 1
                continue
            receipt.mkdir(parents=True, mode=0o700)
            safe_write(receipt / "started.json", intent)
            started += 1
            run(folder, iid)
        try:
            require(read_bytes(receipt / "started.json", root) == intent, "Unidentified evaluator attempt")
            files = fingerprint(folder)
            verdict = receipt / "control.json"
            if not verdict.exists() and verify is not None:
                passed = verify(folder, iid)
                require(type(passed) is bool and files == fingerprint(folder), "Changed control")
                safe_write(verdict, encode(dict(source=sha(intent), passed=passed, files=files)))
            evidence = read_json(verdict, root)
            require(evidence == dict(source=sha(intent), passed=True, files=files) and evidence["passed"] is True,
                    "Unverified control")
        except (Problem, OSError, TypeError, KeyError, AttributeError):
            totals["blocked"] += 1
        else:
            anchors.append(sha(encode(evidence)))
            totals["passed"] += 1
    return dict(status="CONTROLS_PASSED" if totals["passed"] == len(ids) else "HOLD",
                expected=len(ids), plan_sha256=digest, receipt_sha256=sha(encode(anchors)),
                authorizes_inference=False, model_calls=0, **totals)


def separate(root, source, checkout):
    require(not root.is_relative_to(checkout) and not source.is_relative_to(root),
            "Use separate operator and source directories")
    if len(source.parents) >= 3 and source.parents[1].name == "artifacts":
        require(not root.is_relative_to(source.parents[2]), "Do not store controls inside the solver checkout")
    for parent in (root, *root.parents):
        require(not (parent / "claw_swebench").is_dir() and not (parent / ".git").exists(),
                "Keep control artifacts out of checkouts")


def parameters(source, digest):
    raw = read_bytes(source)
    require(sha(raw) == digest, "Wrong plan digest")
    plan = parse(raw)
    split = plan["split"]
    name, count = SPLITS[split]
    joined = ("\n".join(plan["ids"]) + "\n").encode()
    require(plan["upstream"] == LOCK["commit"] and len(plan["ids"]) == count and
            LOCK["sha256"][name] in (sha(joined), sha(joined[:-1])) and
            all(task["grader"] == LOCK["graderHarnessTree"] for task in plan["tasks"].values()),
            "Different grader or task set")
    return plan

def run_controls(plan, digest, root, specs, maximum):
    """The cached official dataset and control materials belong exclusively to the evaluator."""
    import docker
    from swebench.harness.grading import get_eval_report
    from swebench.harness.run_evaluation import run_instance
    from swebench.harness.test_spec.test_spec import TestSpec
    from swebench.harness.utils import load_swebench_dataset
    require(grader_digest() == LOCK["graderHarnessTree"], "Changed grading code")
    ids, tasks = plan["ids"], plan["tasks"]
    selected = set(ids)
    data = {}
    for row in load_swebench_dataset(DATASETS[plan["split"]], "test"):
        iid = row["instance_id"]
        if iid in selected:
            task = tasks[iid]
            require(iid not in data and row["base_commit"] == task["base_commit"] and
                    sha(row["problem_statement"].encode()) == task["prompt_sha256"] and
                    isinstance(row.get("patch"), str) and row["patch"].strip(),
                    "Control data differs from the prepared dataset")
            data[iid] = row["patch"]
    require(selected == set(data), "Control records incomplete")
    # Check every spec before launching the first container. Never regenerate test scripts.
    suite = {iid:frozen_spec(specs, iid, tasks[iid], TestSpec) for iid in ids}

    def prediction(iid):
        return dict(instance_id=iid, model_name_or_path=LABEL, model_patch=data[iid])

    def launch(directory, iid):
        capacity(specs, root)
        task = tasks[iid]
        client = docker.from_env()
        try:
            require(client.images.get(suite[iid].instance_image_key).id == task["image_id"],
                    "Changed control image")
            with contextlib.chdir(root):
                run_instance(test_spec=suite[iid], pred=prediction(iid), rm_image=False, force_rebuild=False,
                             client=client, run_id=directory.parent.parent.name, timeout=1800, rewrite_reports=False)
        finally:
            client.close()

    def verify(directory, iid):
        task = tasks[iid]
        spec = suite[iid]
        expected = dict(task, patch_sha256=sha(data[iid].encode()))
        if not check_outcome(iid, task, directory, expected["patch_sha256"]):
            return False
        _, parsed = parse_output(directory, expected, spec, prediction(iid), get_eval_report)
        return (encode(read_json(directory / "report.json", directory)) == encode(parsed)
                and all_targets(parsed, iid, spec.FAIL_TO_PASS, spec.PASS_TO_PASS))

    with (root / ".lock").open("a+b") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        # Some evaluators print filenames, diffs or test names. Keep the stream private.
        with (root / "operator.log").open("a") as out, contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            return inspect(root, digest, ids, tasks, maximum, launch, verify)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("status", "evaluate-controls", "review-controls"))
    parser.add_argument("--contract", type=Path, required=True)
    parser.add_argument("--plan-sha256", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--specs", type=Path)
    parser.add_argument("--max-new", type=int, default=0)
    args = parser.parse_args()
    require(sys.flags.isolated and not sys.flags.optimize and sys.flags.dont_write_bytecode,
            "Use the evaluator's Python with -I -B")
    os.umask(0o077)
    source = args.contract.resolve(strict=True)
    root = args.output.resolve(strict=True)
    separate(root, source, HERE.parents[5])
    require(root.is_dir() and root.stat().st_uid == os.getuid() and root.stat().st_mode & 0o077 == 0,
            "Use a separate private directory outside the source tree")
    plan = parameters(source, args.plan_sha256)
    if args.action == "status":
        require(not args.max_new and args.specs is None, "Status never runs controls")
        return inspect(root, args.plan_sha256, plan["ids"], plan["tasks"], 0, None, None)
    clean = isolated(os.environ)
    os.environ.clear()
    os.environ.update(clean)
    require(args.specs is not None, "Frozen grading specifications are required")
    if args.action == "review-controls":
        require(args.max_new == 0, "Review never launches a new control")
    else:
        require(0 < args.max_new <= len(plan["ids"]), "Select the control batch size")
    specs = args.specs.resolve(strict=True)
    require(specs.is_dir() and not specs.is_relative_to(root) and not root.is_relative_to(specs),
            "Keep frozen specs outside the control directory")
    for path in (root / ".lock", root / "operator.log"):
        require(not path.is_symlink() and (not path.exists() or path.is_file() and path.stat().st_nlink == 1),
                "Unsafe control file")
    return run_controls(plan, args.plan_sha256, root, specs, args.max_new)


if __name__ == "__main__":
    try:
        summary = main()
        print(json.dumps(summary, sort_keys=True))
        sys.exit(0 if summary["status"] == "CONTROLS_PASSED" else 2)
    except Exception as error:
        sys.exit(str(error) if isinstance(error, Problem) else "Control blocked. Preserve the private evaluator log.")
