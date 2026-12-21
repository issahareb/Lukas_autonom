# SPDX-License-Identifier: AGPL-3.0-only
"""Generate the public benchmark index from the versioned evidence, entirely offline."""
import argparse
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs/benchmarks"
REPO = "https://github.com/issahareb/Lukas_autonom"
SITE = "https://issahareb.github.io/Lukas_autonom/"
BASE = REPO + "/blob/main/docs/benchmarks/"
RAW = "https://raw.githubusercontent.com/issahareb/Lukas_autonom/main/docs/benchmarks/"
WILD = "wildclaw-glm5-2026-12-21"
TAU = "tau2-2026-12-21"
CLAW = "claw-swe-xhigh-2026-12-19"


def entries(folder, name):
    with (DOCS / folder / name).open(encoding="utf-8", newline="") as stream:
        return list(csv.DictReader(stream))


def load(folder, name="summary.json"):
    return json.loads((DOCS / folder / name).read_text(encoding="utf-8"))


def evidence(folder, records):
    for name in ("README.md", "verify.py", records):
        if not (DOCS / folder / name).is_file():
            raise ValueError(f"Missing evidence for {folder}: {name}")
    return dict(report=BASE + folder + "/README.md", records=RAW + folder + "/" + records,
                verifier=BASE + folder + "/verify.py")


def index():
    wild = load(WILD)
    group = wild["groups"]["all"]
    costs = wild["accounting"]
    runs = [dict(
        id="wildclaw-3", benchmark="WildClawBench", model="GLM-5", date="2026-12-21",
        metric="mean_task_score", tasks=group["count"], points=float(group["points"]),
        percent=float(group["percent"]), zeros=group["zeros"], timeouts=len(wild["timeouts"]),
        previous_percent=float(group["previous_percent"]),
        estimated_usd=costs["including_search_micro_usd"] / 1e6,
        upper_usd=costs["upper_micro_usd"] / 1e6,
        scope="Model receipts and Brave at list price. One unsettled request is included only in the upper bound.",
        notes="Additional tools, substitute audio judge and technical recoveries. One grade per task.",
        previous_report=BASE + "wildclaw-glm5-2026-12-20/README.md",
        **evidence(WILD, "results.csv"))]
    tau = load(TAU)
    for model in ("DeepSeek V4.1 Flash", "GPT-4.1"):
        key = model.lower().replace(" ", "-")
        row = tau[key]["all"]
        runs.append(dict(
            id="tau2-" + key, benchmark="τ²-Bench", aliases=["Tau2-Bench", "tau2-bench"],
            framework="Exgentic", version="0.1.3", model="DeepSeek V4.1 Flash", customer=model,
            date="2026-12-21", metric="passes_over_scheduled", tasks=row["attempts"],
            passed=row["passes"], graded=row["graded"], ungraded=row["attempts"] - row["graded"],
            percent=round(100 * row["passes"] / row["attempts"], 2),
            domains={d: {k: v[k] for k in ("passes", "attempts", "graded")}
                     for d, v in tau[key]["domains"].items()},
            usd=(row["agent_nano_usd"] + row["sim_nano_usd"]) / 1e9,
            scope="Agent and customer including incomplete sessions.",
            notes="Customer and agent output limits varied between runs. Ungraded cases remain in the denominator.",
            **evidence(TAU, "cases.csv")))
    fixed = entries(CLAW, "results.csv")
    passed = sum(r["reviewed"] == "1" for r in fixed)
    runs.append(dict(
        id="claw-swe-xhigh", benchmark="Claw-SWE-Bench", model="DeepSeek V4.1 Flash",
        date="2026-12-19", metric="reviewed_passes", tasks=len(fixed), passed=passed,
        initial_passes=sum(r["initial"] == "1" for r in fixed), percent=round(100 * passed / len(fixed), 1),
        usd=16.067820744, scope="Provider-reported model charges per the fixed-effort report.",
        notes="One attempt per task. Technical rechecks of unchanged patches. Three missing reports count as zero.",
        previous_report=REPO + "/blob/main/artifacts/api-server/bench/swe/claw/results/lukas-v3-350-1.md",
        **evidence(CLAW, "results.csv")))
    known = load("grok-4.7", "data/summary.json")["combined"]["lukas"]
    dynamic = [r for r in entries("grok-4.7-dynamic", "decisions.csv") if r["arm"] == "lukas"]
    for folder, records, name, date, n, correct, usd in [
        ("grok-4.7", "data/summary.json", "Known records", "2026-12-17",
         known["n"], known["passed"], known["usd"]),
        ("grok-4.7-dynamic", "decisions.csv", "Changing rules", "2026-12-19",
         len(dynamic), sum(int(r["passed"]) for r in dynamic),
         round(sum(int(r["ticks"]) for r in dynamic) / 1e10, 6)),
    ]:
        runs.append(dict(
            id=folder, benchmark="Synthetic business decisions", scenario=name, model="Grok 4.7",
            date=date, metric="correct_decisions", tasks=n, passed=correct,
            percent=round(100 * correct / n, 2), usd=usd, scope="L.U.K.A.S. arm only.",
            **evidence(folder, records)))
    return dict(schema_version=1, project="L.U.K.A.S.", updated="2026-12-21",
                status="self-reported", independently_replicated=False, currency="USD",
                infrastructure_included=False, overview=SITE, reports=BASE + "README.md", runs=runs)


def table(data, de):
    def local(value):
        return value.replace(".", ",") if de else value

    def link(label, run):
        return f"[{label}](docs/benchmarks/{run['report'].removeprefix(BASE)})"

    wild, ds, gpt, swe = data["runs"][:4]
    lines = ["| Benchmark | Ergebnis | USD |" if de else "| Benchmark | Result | USD |",
             "|---|---:|---:|"]
    percent = " %" if de else "%"
    for label, run in [("WildClawBench · GLM-5", wild), ("τ²-Bench · DeepSeek", ds),
                       ("τ²-Bench · GPT-4.1", gpt), ("Claw-SWE-Bench · xhigh", swe)]:
        if run is wild:
            price = "≈" + local(f"{run['estimated_usd']:.2f}")
            score = local(str(run["percent"])) + percent + f" · {run['tasks']}" + (" Aufgaben" if de else " tasks")
        else:
            price = local(f"{run['usd']:.2f}")
            score = f"{run['passed']}/{run['tasks']} · " + local(str(run["percent"])) + percent
        lines.append(f"| {link(label, run)} | {score} | {price} |")
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="Update the JSON and the two README tables")
    args = parser.parse_args()
    data = index()
    expected = {ROOT / "benchmarks.json": json.dumps(data, ensure_ascii=False, indent=2) + "\n"}
    marker = "<!-- benchmark-index -->\n"
    for de in (False, True):
        path = ROOT / ("README.de.md" if de else "README.md")
        text = path.read_text(encoding="utf-8")
        if text.count(marker) != 1:
            raise ValueError(f"Expected one benchmark table in {path.name}")
        lead, rest = text.split(marker)
        _, tail = rest.split("\n\n", 1)
        expected[path] = lead + marker + table(data, de) + "\n\n" + tail
    for path, content in expected.items():
        if args.write:
            path.write_text(content, encoding="utf-8")
        elif not path.exists() or path.read_text(encoding="utf-8") != content:
            raise SystemExit(f"Outdated {path.name}. Check the evidence and run {__file__} --write.")
    print("PASS  Public benchmark index and both linked tables")


if __name__ == "__main__":
    main()
