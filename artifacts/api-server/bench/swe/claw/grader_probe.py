# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Verify the frozen grader and reconstruct a missing report from *existing* logs only."""
import argparse
import hashlib
import importlib.metadata
import json
import os
import re
from pathlib import Path
import sys
import tempfile

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))

import run_receipts
from sealed_patch import Problem, encode, parse, read_bytes, read_json, require, safe_write, sha

HERE = Path(__file__).resolve().parent
DATASETS = {"verified": "princeton-nlp/SWE-bench_Verified",
            "multilingual": "SWE-bench/SWE-bench_Multilingual"}


def grader_digest():
    lock = read_json(HERE / "upstream.lock.json")
    dist = importlib.metadata.distribution("swebench")
    require("swebench==" + dist.version == lock["grader"], "Wrong grader version")
    root = Path(dist.locate_file("swebench/harness"))
    hashes = {p.relative_to(root.parent.parent).as_posix(): sha(read_bytes(p, root)) for p in root.rglob("*.py")}
    tree = hashlib.sha256(json.dumps(hashes, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    require(tree == lock["graderHarnessTree"], "Changed grading code")
    return tree


def confirm_output(directory, expected, spec, prediction):
    iid = spec.instance_id
    script = read_bytes(directory / "eval.sh", directory)
    patch = read_bytes(directory / "patch.diff", directory)
    output = read_bytes(directory / "test_output.txt", directory)
    require(expected["instance_id"] == prediction["instance_id"] == iid and patch.strip() and
            expected["patch_sha256"] == sha(patch) and patch == prediction["model_patch"].encode() and
            expected["script_sha256"] == sha(script) and script == spec.eval_script.encode(),
            "Evidence belongs to another task, script or patch")
    start = output.find(b">>>>> Start Test Output")
    require(start >= 0 and output.find(b">>>>> End Test Output", start) > start and
            b"Timeout error:" not in output, "Test output missing, truncated or timed out")
    return output


def parse_output(directory, expected, spec, prediction, evaluate):
    output = confirm_output(directory, expected, spec, prediction)
    # Use the same entry point as swebench.harness.run_evaluation's rewrite_reports branch.
    # An immutable copy keeps the parser and the receipt tied to the same bytes.
    # Use the grading volume whose capacity the guard checked before execution.
    with tempfile.TemporaryDirectory(dir=directory) as name:
        log = Path(name) / "test_output.txt"
        safe_write(log, output)
        report = evaluate(test_spec=spec, prediction=prediction, test_log_path=log, include_tests_status=True)
    require(isinstance(report, dict) and list(report) == [spec.instance_id], "Missing or foreign verdict")
    row = report[spec.instance_id]
    require(type(row.get("resolved")) is bool and row.get("patch_successfully_applied") is True,
            "No conclusive grade in saved output")
    require(output == confirm_output(directory, expected, spec, prediction), "Log changed while parsing")
    return output, report


def verify_report(directory, expected, spec, prediction, evaluate):
    """Compare the existing report with another parse of the original output. No container."""
    from first_pass import verification
    output, official = parse_output(directory, expected, spec, prediction, evaluate)
    files = {k:read_bytes(directory / k, directory) for k in ("report.json", "patch.diff", "eval.sh", "test_output.txt")}
    require(encode(parse(files["report.json"])) == encode(official) and files["test_output.txt"] == output,
            "The original report differs from the pinned parser or test log")
    path = directory / "verified.json"
    receipt = encode(verification(expected, files))
    if path.exists() or path.is_symlink():
        require(read_bytes(path, directory) == receipt, "Grader verification changed")
    else:
        safe_write(path, receipt)


def recover_report(directory, expected, spec, prediction, evaluate):
    dest = directory / "report.json"
    require(not dest.exists() and not dest.is_symlink(), "An existing verdict is immutable")
    output, report = parse_output(directory, expected, spec, prediction, evaluate)
    receipt = {"operation": "parse_existing_output", "instance_id": spec.instance_id,
               "output_sha256": sha(output), "report_sha256": sha(encode(report)),
               "patch_sha256": expected["patch_sha256"], "script_sha256": expected["script_sha256"]}
    sidecar = directory / "recovery.json"
    if sidecar.exists():
        require(read_json(sidecar, directory) == receipt, "Conflicting recovery metadata")
    else:
        safe_write(sidecar, encode(receipt))
    safe_write(dest, encode(report))


def select_instances(split, ids):
    from swebench.harness.utils import load_swebench_dataset
    from swebench.harness.test_spec.test_spec import make_test_spec
    from swebench.harness.log_parsers import MAP_REPO_TO_PARSER
    rows = [x for x in load_swebench_dataset(DATASETS[split], "test") if x["instance_id"] in ids]
    require(len(rows) == len(set(ids)) == len(ids) and {r["instance_id"] for r in rows} == set(ids),
            "Grader dataset missing or duplicating selected tasks")
    specs = {}
    for row in rows:
        instance = make_test_spec(row, namespace="swebench")
        require(instance.repo in MAP_REPO_TO_PARSER and instance.eval_script.strip() and instance.FAIL_TO_PASS,
                "No registered grader, test script or target tests")
        specs[instance.instance_id] = (row, instance)
    return specs


def freeze_spec(folder, row, spec):
    from dataclasses import asdict
    raw = encode(asdict(spec))
    require(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*", spec.instance_id), "Invalid spec id")
    path = folder / (spec.instance_id + ".json")
    if path.exists():
        require(read_bytes(path, folder) == raw, "Prepared grading specification changed")
    else:
        safe_write(path, raw)
    return dict(instance_id=spec.instance_id, base_commit=row["base_commit"], image=spec.instance_image_key,
                prompt_sha256=sha(row["problem_statement"].encode()), script_sha256=sha(spec.eval_script.encode()),
                tests_sha256=sha(encode([spec.FAIL_TO_PASS, spec.PASS_TO_PASS])), spec_sha256=sha(raw))


def frozen_spec(folder, iid, contract, factory):
    raw = read_bytes(folder / (iid + ".json"), folder)
    require(sha(raw) == contract["spec_sha256"], "Stored grading specification changed")
    spec = factory(**parse(raw))
    require(spec.instance_id == contract["instance_id"] == iid and
            spec.instance_image_key == contract["image"] and
            sha(spec.eval_script.encode()) == contract["script_sha256"] and
            sha(encode([spec.FAIL_TO_PASS, spec.PASS_TO_PASS])) == contract["tests_sha256"],
            "Unexpected grader script, image or target tests")
    return spec


def check_specs(folder, tasks, digest, factory, *, selected=None):
    """Deserialize the entire split using the installed grader without running a test."""
    require(isinstance(tasks, dict) and 0 < len(tasks) <= 300, "Missing or unexpected grading tasks")
    for iid, task in tasks.items():
        require(re.fullmatch(r"[a-z0-9][a-z0-9_.-]*", iid) and task["grader"] == digest,
                "Invalid task or changed grader")
        spec = frozen_spec(folder, iid, task, factory)
        if selected is not None:
            selected[iid] = spec
    return sha(encode(tasks))


def daemon_key(info):
    """Compare the SDK and CLI without writing daemon details to the run folder."""
    fields = ("ID", "ServerVersion", "Architecture", "OSType", "DockerRootDir")
    require(isinstance(info, dict) and all(isinstance(info.get(k), str) and info[k].strip() for k in fields),
            "Incomplete Docker daemon identity")
    return sha(encode({k: info[k] for k in fields}))


def runtime_key(client, expected_daemon):
    require(client.ping() is True, "Docker is unavailable to the grader")
    daemon = daemon_key(client.info())
    require(daemon == expected_daemon, "The CLI and grader point to different Docker engines")
    software = {pkg: importlib.metadata.version(pkg) for pkg in ("docker", "requests", "urllib3")}
    return sha(encode([daemon, sys.version.split()[0], software]))


def runtime_receipt(client, job, specs):
    """Read-only admission through the grader's Docker client. Never pull, run or remove."""
    runtime = runtime_key(client, job["daemon"])
    run = job["run"]
    require(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,80}", run), "Bad run identifier")
    names = {spec.get_instance_container_name(run) for spec in specs.values()}
    require(len(names) == len(specs) > 0, "Duplicate or missing evaluation container names")
    # Include stopped containers. Their names are still reserved by Docker.
    for existing in client.containers.list(all=True, sparse=True):
        aliases = existing.attrs.get("Names")
        require(isinstance(aliases, list) and aliases and all(isinstance(n, str) and n for n in aliases),
                "Could not verify available evaluation container names")
        require(names.isdisjoint(n.lstrip("/") for n in aliases), "Evaluation container name already in use")
    images = {}
    for iid, spec in specs.items():
        image = client.images.get(spec.instance_image_key).id
        require(isinstance(image, str) and re.fullmatch(r"sha256:[a-f0-9]{64}", image),
                "Grader did not return an immutable image ID")
        images[iid] = image
    return {"runtime": runtime, "images": sha(encode(images))}


def confirm_runtime(receipt, tasks, expected):
    require(isinstance(expected, str) and re.fullmatch(r"[a-f0-9]{64}", expected)
            and receipt["runtime"] == expected, "The grading runtime changed after preparation")
    require(receipt["images"] == sha(encode({iid: task["image_id"] for iid, task in tasks.items()})),
            "Docker SDK image IDs differ from the frozen CLI images")


def evaluate_once(job, spec):
    """Delegate the exact precomputed test specification to the official single-instance worker."""
    import docker
    from swebench.harness.run_evaluation import run_instance
    from guarded_infer import MODEL
    task = job["expected"]
    prediction = job["prediction"]
    run = job["run"]
    require(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,80}", run), "Bad run identifier")
    folder = Path("logs/run_evaluation") / run / MODEL.replace("/", "__") / spec.instance_id
    require(not folder.exists() and not folder.is_symlink() and folder.resolve().is_relative_to(Path.cwd()),
            "First grading attempt already exists")
    require(prediction["instance_id"] == spec.instance_id and prediction["model_name_or_path"] == MODEL and
            prediction["model_patch"].strip() and sha(prediction["model_patch"].encode()) == task["patch_sha256"],
            "Wrong prediction")
    client = docker.from_env()
    try:
        receipt = runtime_receipt(client, job, {spec.instance_id: spec})
        confirm_runtime(receipt, {spec.instance_id: task}, job["runtime"])
        marker = Path(job["marker"])
        require(marker.is_absolute() and marker.name == "grading.json" and marker.parent.name == spec.instance_id,
                "Unexpected first-grading marker")
        # A failed client handshake is not a first attempt. Seal only after
        # setup succeeds, immediately before handing off to the real grader.
        run_receipts.reserve(Path(job["specs"]), job["plan_sha256"], marker.parent, "grading", encode(task))
        safe_write(marker, encode(task))
        run_instance(test_spec=spec, pred=prediction, rm_image=False, force_rebuild=False,
                     client=client, run_id=run, timeout=1800, rewrite_reports=False)
    finally:
        client.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["prepare", "check", "grade", "recover", "verify"])
    args = parser.parse_args()
    require(not sys.flags.optimize and sys.flags.isolated, "Use python -I -B without optimization")
    os.umask(0o077)
    os.environ.update(HF_DATASETS_OFFLINE="1", HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")
    digest = grader_digest()
    job = parse(sys.stdin.buffer.read())
    folder = Path(job["specs"])
    require(folder.is_dir() and not folder.is_symlink(), "Invalid grading directory")
    result = {"grader": digest}
    if args.mode == "check":
        from swebench.harness.test_spec.test_spec import TestSpec
        from swebench.harness.run_evaluation import run_instance
        from swebench.harness.grading import get_eval_report
        require(callable(get_eval_report) and callable(run_instance), "Missing grader entry point")
        selected = {}
        result["checked"] = check_specs(folder, job["tasks"], digest, TestSpec, selected=selected)
    elif args.mode == "prepare":
        specs = select_instances(job["split"], job["ids"])
        result["tasks"] = {iid: freeze_spec(folder, row, spec) for iid, (row, spec) in specs.items()}
        selected = {iid: spec for iid, (_, spec) in specs.items()}
    else:
        from swebench.harness.test_spec.test_spec import TestSpec
        from swebench.harness.grading import get_eval_report
        expected = job["expected"]
        require(expected["grader"] == digest, "Changed grader")
        spec = frozen_spec(folder, expected["instance_id"], expected, TestSpec)
        if args.mode == "recover":
            recover_report(Path(job["directory"]), expected, spec, job["prediction"], get_eval_report)
        elif args.mode == "grade":
            evaluate_once(job, spec)
        if expected.get("evidence_version") == 2:
            verify_report(Path(job["directory"]), expected, spec, job["prediction"], get_eval_report)
    if args.mode in ("prepare", "check"):
        import docker
        client = docker.from_env()
        try:
            result.update(runtime_receipt(client, job, selected))
        finally:
            client.close()
    print("LUKAS-GRADER " + encode(result).decode().strip())


if __name__ == "__main__":
    main()
