# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Summarize existing unguarded runs with a fixed denominator.

Use pilot.py for frozen first-pass runs. This tool cannot launch a worker,
re-grade a patch or establish the provenance of a historical report.
"""
import argparse
from collections import Counter
import fcntl
import json
import math
import os
from pathlib import Path
import re
import sys
import tempfile

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from costs import summarize, valid_count
from official_report import historical_only, verdict
from run_receipts import exists
from sealed_patch import read_bytes, read_json, require, safe_write, sha

# Language of each benchmark repository (SWE-bench Verified-Mini is all Python).
LANGUAGES = {
    "apache": "Java", "google": "Java", "projectlombok": "Java", "javaparser": "Java", "reactivex": "Java",
    "fasterxml": "Java", "mockito": "Java",
    "preactjs": "JS/TS", "axios": "JS/TS", "vuejs": "JS/TS", "babel": "JS/TS", "mrdoob": "JS/TS",
    "immutable-js": "JS/TS", "facebook": "JS/TS",
    "tokio-rs": "Rust", "sharkdp": "Rust", "astral-sh": "Rust", "uutils": "Rust", "nushell": "Rust",
    "burntsushi": "Rust",
    "caddyserver": "Go", "prometheus": "Go", "gin-gonic": "Go", "gohugoio": "Go", "hashicorp": "Go",
    "rubocop": "Ruby", "fastlane": "Ruby", "jekyll": "Ruby", "faker-ruby": "Ruby", "fluent": "Ruby",
    "jordansissel": "Ruby",
    "laravel": "PHP", "phpoffice": "PHP", "php-cs-fixer": "PHP", "briannesbitt": "PHP",
    "redis": "C/C++", "fmtlib": "C/C++", "jqlang": "C/C++", "micropython": "C/C++", "valkey-io": "C/C++",
    "nlohmann": "C/C++",
}
PYTHON_REPOS = {"django", "sympy", "sphinx-doc", "matplotlib", "scikit-learn", "astropy", "pydata",
                "pytest-dev", "pylint-dev", "psf", "mwaskom", "pallets"}


def language(iid):
    owner = iid.split("__", 1)[0].lower()
    return "Python" if owner in PYTHON_REPOS else LANGUAGES.get(owner, "Other")


def identifier(text):
    require(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*", text) and text != "synthetic-pilot",
            "Invalid or reserved identifier")
    return text


def numbers(record, name, old=None):
    value = record.get(name, record.get(old))
    if old and old in record and name in record:
        require(record[old] == value and type(record[old]) is type(value), "Ambiguous agent result")
    require(value is None or valid_count(value) or
            (name == "durationSeconds" and type(value) is float and math.isfinite(value) and value >= 0),
            "Invalid task measurement")
    return value


def load_task(bench, work, run, iid, strict=False):
    task, reports = historical_only(bench, work, run, iid)
    matches = list(reports.glob("*/" + iid + "/report.json"))
    require(len(matches) <= 1, "Multiple reports for one task")
    outcome, failed_targets, regressions = "pending", [], []
    if matches:
        folder = matches[0].parent
        historical_only(bench, work, run, iid, folder)
        outcome, failed_targets, regressions = verdict(read_json(matches[0], reports), iid)
    path = task / "lukas/result.json"
    result = read_json(path, task) if exists(path) else {}
    require(isinstance(result, dict) and result.get("synthetic", False) is False, "Invalid agent result")
    require(not strict or matches and result, "Lite-80 requires an agent result and verdict for every ID")
    return dict(instance=iid, run_id=run, language=language(iid), outcome=outcome,
                finish=result.get("finish"), turns=numbers(result, "turns", "runden"),
                seconds=numbers(result, "durationSeconds", "dauerSek"), patchBytes=numbers(result, "patchBytes"),
                usage=result.get("usage", {}), failedTargets=failed_targets, regressions=regressions,
                repeated=any(task.glob("legacy-retry-*")))


def legacy_fields(rows):
    # Preserve the serialized keys and verdict values used by earlier readers.
    labels = {"pending": "keine Auswertung", "resolved": "gelöst", "unresolved": "ungelöst",
              "patch_not_applied": "Patch nicht anwendbar"}
    return [dict(instance=r["instance"], run_id=r["run_id"], sprache=r["language"],
                 ergebnis=labels[r["outcome"]], finish=r["finish"], runden=r["turns"],
                 sek=r["seconds"], patchBytes=r["patchBytes"], usage=r["usage"],
                 f2p_fehler=r["failedTargets"], p2p_fehler=r["regressions"]) for r in rows]


def report(name, parts, bench, work, lite=False):
    pairs = []
    for run, source in parts:
        identifier(run)
        tasks = [identifier(t.strip()) for t in Path(source).read_text(encoding="utf-8").splitlines() if t.strip()]
        require(tasks, "Empty task list")
        pairs.extend((run, iid) for iid in tasks)
    require(len({iid for _, iid in pairs}) == len(pairs), "Duplicate task ID across parts")
    if lite:
        require(Counter(language(iid) for _, iid in pairs) == {lang: 10 for lang in {*LANGUAGES.values(), "Python"}},
                "Lite-80 requires ten tasks in each of eight languages")
    rows = [load_task(bench, work, run, iid, lite) for run, iid in pairs]
    expected = len(rows)
    resolved = sum(row["outcome"] == "resolved" for row in rows)
    graded = sum(row["outcome"] != "pending" for row in rows)
    rate = round(100 * resolved / expected, 1) if graded == expected else None
    repeated = sum(row["repeated"] for row in rows)
    costs = summarize([row["usage"] for row in rows], expected, resolved, graded == expected,
                      comparable=not repeated)
    totals = costs["tokens"]
    fresh, cached = totals["input"], totals["cacheRead"]
    cache = (round(100 * cached / (fresh + cached), 1)
             if fresh is not None and cached is not None and fresh + cached else None)
    languages = {}
    for row in rows:
        passed, count = languages.get(row["language"], (0, 0))
        languages[row["language"]] = (passed + (row["outcome"] == "resolved"), count + 1)
    return dict(run_id=name, parts=parts, languages=languages, resolved=resolved, instances=expected,
                percent=rate, graded=graded, repeatedTasks=repeated, cachePercent=cache, results=rows, **costs,
                teile=parts, sprachen=languages, geloest=resolved, instanzen=expected, quote=rate,
                ausgewertet=graded, gemeldeteKostenUsd=costs["reportedCostUsd"],
                kostenBelege=costs["reportedTaskCosts"], cache_anteil=cache, ergebnisse=legacy_fields(rows))


def fmt(value, units=""):
    return "unknown" if value is None else f"{value:,}{units}"


def price(value):
    return "unknown" if value is None else f"{value:.8f}"


def markdown(data):
    n, passed, graded = data["instances"], data["resolved"], data["graded"]
    rate = data["percent"]
    status = (f"**{passed} of {n} resolved ({rate:.1f}%)**" if rate is not None else
              f"**Pending** · {graded} of {n} graded · {passed} resolved · no overall rate yet")
    tokens = data["tokens"]
    md = [f"# Claw-SWE-Bench · L.U.K.A.S. · `{data['run_id']}`", "", status, "",
          f"The provider reported complete costs for {data['reportedTaskCosts']} of {n} tasks. "
          f"Known charges total {price(data['knownCostUsd'])} USD.",
          "", "| Model costs in USD | Total | Per resolved task |", "|---|---:|---:|",
          f"| Provider | {price(data['reportedCostUsd'])} | {price(data['reportedPerResolvedUsd'])} |",
          f"| Common token prices | {price(data['referenceCostUsd'])} | {price(data['referencePerResolvedUsd'])} |",
          "", "The common tariff uses $0.30 per million fresh input tokens, $0.006 per million cache reads "
          "and $1.20 per million output tokens. Any separately billed cache writes need a separate tariff.",
          "Both ratios include the cost of unsuccessful attempts and require at least one verified success.", "",
          f"Fresh input {fmt(tokens['input'])} · Cache reads {fmt(tokens['cacheRead'])} "
          f"({fmt(data['cachePercent'], '%')}) · Output {fmt(tokens['output'])}", ""]
    if data["repeatedTasks"]:
        md.extend(["Retry folders exist. Reconcile all attempts before comparing costs.", ""])
    if rate is not None:
        md.extend(["| Language | Resolved | Rate |", "|---|---:|---:|"])
        for lang, (won, count) in sorted(data["languages"].items()):
            md.append(f"| {lang} | {won} / {count} | {100 * won / count:.1f}% |")
        md.append("")
    md.extend(["| Task | Result | Turns | Time | Patch | Fresh | Cached | Output |", "|---|---|---:|---:|---:|---:|---:|---:|"])
    for row in data["results"]:
        usage = row["usage"]
        md.append(f"| `{row['instance']}` | {row['outcome']} | {fmt(row['turns'])} | {fmt(row['seconds'], ' s')} | "
                  f"{fmt(row['patchBytes'], ' B')} | {fmt(usage.get('input'))} | {fmt(usage.get('cacheRead'))} | "
                  f"{fmt(usage.get('output'))} |")
    md.extend(["", "This is a local summary of existing reports. A comparison needs the same tasks, "
               "model, effort and retry rules, independent runs and verifiable receipts for every task.", ""])
    return "\n".join(md)


def publish(out, name, summary, table):
    """Update only the two private summaries and preserve different earlier versions."""
    out.mkdir(mode=0o700, parents=True, exist_ok=True)
    directory = os.open(out, os.O_DIRECTORY | os.O_NOFOLLOW)
    pending = []
    try:
        fcntl.flock(directory, fcntl.LOCK_EX | fcntl.LOCK_NB)
        for suffix, data in [(".json", summary), (".md", table)]:
            path = out / (name + suffix)
            if exists(path):
                old = read_bytes(path, out)
                if old != data:
                    earlier = path.with_name(path.name + "." + sha(old) + ".bak")
                    if not exists(earlier):
                        safe_write(earlier, old)
                    require(read_bytes(earlier, out) == old, "Conflicting summary backup")
            fd, stage = tempfile.mkstemp(prefix=".summary-", dir=out)
            pending.append((Path(stage), path))
            with os.fdopen(fd, "wb") as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
        for stage, path in pending:
            os.replace(stage, path)
        os.fsync(directory)
    finally:
        for stage, _ in pending:
            stage.unlink(missing_ok=True)
        os.close(directory)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("run_id", help="Run ID or summary name for --part")
    parser.add_argument("instance_file", nargs="?")
    parser.add_argument("--part", "--teil", nargs=2, action="append", metavar=("RUN_ID", "FILE"))
    root = Path(os.getenv("CLAW_ROOT") or Path.home() / "bench")
    parser.add_argument("--bench", type=Path, default=os.getenv("CLAW_BENCH") or root / "claw-swe-bench")
    parser.add_argument("--work", type=Path, default=os.getenv("SWEBENCH_WORK_DIR"))
    parser.add_argument("--out", type=Path, default=os.getenv("CLAW_RESULTS"))
    parser.add_argument("--lite80", action="store_true", help="Require ten complete tasks per language")
    parser.add_argument("--check-only", action="store_true", help="Validate without writing or printing summaries")
    parser.add_argument("--require-complete", action="store_true", help="Fail on missing verdicts")
    args = parser.parse_args()
    work = args.work or (root if os.getenv("CLAW_ROOT") else args.bench.resolve().parent) / "work"
    try:
        require(bool(args.part) != bool(args.instance_file), "Choose a task list or --part arguments")
        parts = args.part or [[args.run_id, args.instance_file]]
        data = report(identifier(args.run_id), parts, args.bench, work, args.lite80)
        require(not args.require_complete or data["graded"] == data["instances"], "Missing task reports")
        if not args.check_only:
            table = markdown(data)
            summary = json.dumps(data, ensure_ascii=False, allow_nan=False, indent=2) + "\n"
            publish(args.out or work / "lukas-results", args.run_id, summary.encode(), table.encode())
            print(table, end="")
    except (OSError, ValueError, OverflowError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
