# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Verify the frozen grader and reconstruct a missing report from *existing* logs only."""
import argparse
import hashlib
import importlib.metadata
import json
import os
from pathlib import Path
import sys
import tempfile

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))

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


def recover_report(directory, expected, spec, prediction, evaluate):
    dest = directory / "report.json"
    require(not dest.exists() and not dest.is_symlink(), "An existing verdict is immutable")
    output = confirm_output(directory, expected, spec, prediction)
    # Use the same entry point as swebench.harness.run_evaluation's rewrite_reports branch.
    # An immutable copy keeps the parser and the receipt tied to the same bytes.
    with tempfile.TemporaryDirectory() as name:
        log = Path(name) / "test_output.txt"
        safe_write(log, output)
        report = evaluate(test_spec=spec, prediction=prediction, test_log_path=log, include_tests_status=True)
    require(isinstance(report, dict) and list(report) == [spec.instance_id], "Missing or foreign verdict")
    row = report[spec.instance_id]
    require(type(row.get("resolved")) is bool and row.get("patch_successfully_applied") is True,
            "No conclusive grade in saved output")
    require(output == confirm_output(directory, expected, spec, prediction), "Log changed while parsing")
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["check", "recover"])
    args = parser.parse_args()
    require(not sys.flags.optimize and sys.flags.isolated, "Use python -I -B without optimization")
    os.umask(0o077)
    os.environ.update(HF_DATASETS_OFFLINE="1", HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")
    digest = grader_digest()
    job = parse(sys.stdin.buffer.read())
    specs = select_instances(job["split"], job["ids"])
    if args.mode == "recover":
        from swebench.harness.grading import get_eval_report
        require(len(specs) == 1, "Recover exactly one task")
        row, spec = next(iter(specs.values()))
        require(row["base_commit"] == job["expected"]["base_commit"] and digest == job["expected"]["grader"],
                "Grader or dataset drift")
        recover_report(Path(job["directory"]), job["expected"], spec, job["prediction"], get_eval_report)
    result = {"grader": digest, "tasks": {iid: {
        "base_commit": row["base_commit"], "image": spec.instance_image_key,
        "script_sha256": sha(spec.eval_script.encode()), "prompt_sha256": sha(row["problem_statement"].encode()),
        "tests_sha256": sha(encode([spec.FAIL_TO_PASS, spec.PASS_TO_PASS]))}
        for iid, (row, spec) in specs.items()}}
    print("LUKAS-GRADER " + encode(result).decode().strip())


if __name__ == "__main__":
    main()
