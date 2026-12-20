# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Read local image aliases and host limits for both Claw splits. No workload is started."""
import argparse
import os
from pathlib import Path
import re
import subprocess
import sys

if __name__ == "__main__":
    sys.path.insert(0,str(Path(__file__).resolve().parent))

from fixed import allowed_env, docker
from grader_probe import daemon_key, grader_digest, runtime_key
from host_capacity import capacity_report
from pilot import LOCK, SPLITS, selected
from sealed_patch import Problem, encode, parse, read_bytes, require, sha


def image_names(iid):
    require(re.fullmatch(r"[a-z0-9][a-z0-9_.-]*",iid), "Unsupported image name")
    return ("sweb.eval.x86_64."+iid+":latest",
            "swebench/sweb.eval.x86_64."+iid.replace("__","_1776_")+":latest")


def inventory(raw, lists, *, matched=None):
    """Report only the pinned split counts. Never export unrelated image names."""
    all_tasks = [key for ids in lists.values() for key in ids]
    require(len(all_tasks)==len(set(all_tasks)), "Overlapping task lists")
    names = {name for key in all_tasks for name in image_names(key)}
    require(len(names)==2*len(all_tasks), "Overlapping image aliases")
    images = {}
    for line in raw.decode("utf-8").splitlines():
        fields = line.split()
        if not fields or fields[0] not in names:
            continue
        require(len(fields)==2 and re.fullmatch("sha256:[0-9a-f]{64}",fields[1]), "Unreadable local image ID")
        tag, digest = fields
        require(images.setdefault(tag,digest)==digest, "Ambiguous Docker tag")
    result = {}
    for split, ids in lists.items():
        stats = dict(expected=len(ids), paired=0,local_only=0,official_only=0,missing_both=0,conflicts=0)
        bindings = {}
        for iid in ids:
            a,b = (images.get(key) for key in image_names(iid))
            if a and a==b:
                stats["paired"]+=1
                bindings[iid]=a
            elif a and b:
                stats["conflicts"]+=1
            elif a:
                stats["local_only"]+=1
            elif b:
                stats["official_only"]+=1
            else:
                stats["missing_both"]+=1
        stats["bindings_sha256"]=sha(encode(bindings))
        if matched is not None:
            matched[split] = bindings
        result[split]=stats
    return result


def grader_inventory(info, pairs):
    """Use only the grading interpreter's read APIs. Do not fetch any image or dataset."""
    import docker as sdk
    harness = grader_digest()
    client = sdk.from_env()
    try:
        runtime = runtime_key(client, daemon_key(info))
        digests = {}
        for split, expected in pairs.items():
            images = {iid: client.images.get(image_names(iid)[1]).id for iid in expected}
            require(images == expected, "The SDK resolves different grader images")
            digests[split] = sha(encode(images))
        return dict(harness=harness, runtime=runtime, bindings=digests)
    finally:
        client.close()


def inspect(bench, work, splits, read_docker=docker, resources=None, *, verify_grader=False):
    config="claw_swebench/config.py"
    supported = {LOCK[k][config] for k in ("sha256","installed")}
    require(sha(read_bytes(bench/config,bench)) in supported,"Changed upstream configuration")
    pinned = {s:selected(bench,s)[0] for s in splits}
    report = dict(status="HOLD",model_authorized=False,model_calls=0,containers_started=0,
                  upstream=LOCK["commit"],limits=None,images=None,blockers=[])
    try:
        facts = resources(bench,work) if resources else capacity_report(
            bench,work,parse(read_docker("info","--format","{{json .}}")))
        report["blockers"].extend(facts.get("blockers",[]))
        report["limits"]={key:value for key,value in facts.items() if key!="blockers"}
    except Problem as exc:
        report["blockers"].append(str(exc))
    except (OSError,ValueError,TypeError,KeyError,AttributeError,subprocess.SubprocessError):
        report["blockers"].append("Unable to read effective runner and Docker limits")
    try:
        raw = read_docker("image","ls","--no-trunc","--format","{{.Repository}}:{{.Tag}} {{.ID}}")
        pairs = {}
        report["images"]=inventory(raw,pinned,matched=pairs)
        if any(s["paired"]!=s["expected"] for s in report["images"].values()):
            report["blockers"].append("Missing or conflicting image aliases")
    except (OSError,ValueError,TypeError,KeyError,Problem,subprocess.SubprocessError):
        report["blockers"].append("Unable to verify selected image aliases")
    if verify_grader and report["images"] is not None:
        try:
            info = parse(read_docker("info", "--format", "{{json .}}"))
            report["grader"] = grader_inventory(info, pairs)
        except Exception:
            # Docker SDK exceptions can carry host paths and daemon responses.
            report["blockers"].append("Unable to verify the grading environment or SDK image bindings")
    if not report["blockers"]:
        report["status"]="PREPARE_ONLY"
    return report


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bench",required=True,type=Path)
    parser.add_argument("--work",required=True,type=Path)
    parser.add_argument("--split",choices=tuple(SPLITS))
    parser.add_argument("--verify-grader", action="store_true",
                        help="Run in the grading venv to compare its SDK with the Docker CLI")
    args=parser.parse_args()
    require(sys.flags.isolated and not sys.flags.optimize, "Use python -I -B")
    clean = allowed_env(os.environ)
    os.environ.clear()
    os.environ.update(clean)
    bench,work=args.bench.resolve(strict=True),args.work.resolve(strict=True)
    require(bench.is_dir() and work.is_dir() and bench!=work, "Use separate directories")
    result=inspect(bench,work,[args.split] if args.split else SPLITS,verify_grader=args.verify_grader)
    sys.stdout.buffer.write(encode(result))
    return 0 if result["status"]=="PREPARE_ONLY" else 2


if __name__=="__main__":
    try:
        sys.exit(main())
    except (OSError,ValueError,TypeError,KeyError,Problem) as exc:
        print(str(exc) if isinstance(exc,Problem) else "Cannot read the selected host or task lists",file=sys.stderr)
        sys.exit(2)
