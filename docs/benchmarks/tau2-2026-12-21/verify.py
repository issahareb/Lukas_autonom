# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Recompute the aggregate tables from the two public CSVs. Python 3.11+, offline."""
import csv
import json
import re
from collections import Counter, defaultdict
from decimal import Decimal
from fractions import Fraction
from pathlib import Path
from statistics import mean

HERE = Path(__file__).resolve().parent
SIZES = {"retail": 114, "airline": 50, "telecom": 114}
SAMPLE = {"retail": 100, "airline": 50, "telecom": 100}
CUSTOMERS = ("gpt-4.1", "deepseek-v4.1-flash")


def check(ok, label):
    if not ok:
        raise ValueError(label)


def read(name):
    with (HERE / name).open(encoding="utf-8", newline="") as stream:
        return list(csv.DictReader(stream))


def stats(rows):
    return {
        "attempts": len(rows),
        "graded": sum(r["score"] != "" for r in rows),
        "passes": sum(r["score"] == "1" for r in rows),
        **{k: sum(int(r[k]) for r in rows) for k in
           ("agent_nano_usd", "sim_nano_usd", "agent_calls", "sim_calls")},
    }


def pct(x):
    return round(float(100 * x), 6)


def compute():
    cases = read("cases.csv")
    pairs = defaultdict(dict)
    for r in cases:
        domain, customer, index = r["domain"], r["simulator"], int(r["case_index"])
        key = (domain, index)
        check(customer in CUSTOMERS and 0 <= index < SIZES[domain], key)
        check(customer not in pairs[key] and re.fullmatch("[0-9a-f]{64}", r["id_sha256"]), key)
        pairs[key][customer] = r
        check((r["status"], r["score"]) in
              {("done", "1"), ("done", "0"), ("incomplete", "")}, key)
        check((r["score"] == "") == (r["check_result"] == "no_grade"), key)
        check((r["score"] == "1") == (r["check_result"] == "pass"), key)
        check(r["in_trace_sample"] in {"0", "1"}, key)
        for role in ("agent", "sim"):
            check(int(r[role + "_calls"]) > 0 and int(r[role + "_nano_usd"]) >= 0, key)
    check(len(cases) == 556 and len(pairs) == 278, "Case inventory")
    for key, pair in pairs.items():
        a, b = [pair[c] for c in CUSTOMERS]
        check(all(a[k] == b[k] for k in ("id_sha256", "in_trace_sample")), key)
    refs = defaultdict(dict)
    for r in read("references.csv"):
        key = (r["source"], r["agent"], r["model"])
        d = r["domain"]
        check(d not in refs[key] and 0 <= int(r["passed"]) <= int(r["reported"]) <= int(r["planned"]), key)
        check(int(r["planned"]) == (SAMPLE if r["source"] == "main" else SIZES)[d], key)
        refs[key][d] = r
    check(len(refs) == 26 and all(set(t) == set(SIZES) for t in refs.values()), "Reference groups")
    stamp, = [r for (source, agent, model), r in refs.items() if source == "PR2" and agent == "stampim-agent"]
    result = {"stampim_pr2": {"passed": sum(int(r["passed"]) for r in stamp.values()),
              "reported_usd": str(sum(Decimal(r["total_usd"]) for r in stamp.values()))}}
    for customer in CUSTOMERS:
        selected = [r for r in cases if r["simulator"] == customer]
        data = {"all": stats(selected), "domains": {}, "sample": {}}
        for d in SIZES:
            rows = [r for r in selected if r["domain"] == d]
            sample = [r for r in rows if r["in_trace_sample"] == "1"]
            check(len(set(r["id_sha256"] for r in rows)) == SIZES[d] and len(sample) == SAMPLE[d], d)
            data["domains"][d] = stats(rows)
            data["sample"][d] = stats(sample)
        for scope, denom in (("planned", "attempts"), ("reported", "graded")):
            table = []
            for (source, agent, model), group in refs.items():
                if source == "main":
                    scores = [Fraction(int(group[d]["passed"]), int(group[d][scope])) for d in SIZES]
                    table.append((agent, model, scores + [mean(scores)]))
            check(len(table) == 25, "Exgentic main")
            own = [Fraction(data["sample"][d]["passes"], data["sample"][d][denom]) for d in SIZES]
            own.append(mean(own))
            data[scope] = {d: {"percent": pct(x), "position": 1 + sum(z[i] > x for _, _, z in table),
                                "peers_tied": sum(z[i] == x for _, _, z in table)}
                           for i, (d, x) in enumerate(zip([*SIZES, "macro"], own))}
            if scope == "planned":
                result["reference_macros"] = [
                    {"agent": a, "model": m, "percent": pct(z[-1])}
                    for a, m, z in sorted(table, key=lambda row: -row[-1][-1])]
        result[customer] = data
    valid = [[pair[c] for c in CUSTOMERS] for pair in pairs.values()
             if all(x["score"] for x in pair.values())]
    result["paired"] = dict(Counter(a["score"] + b["score"] for a, b in valid))
    early = [(a, b) for a, b in valid if a["domain"] == "retail" and
             a["agent_max_output"] == b["agent_max_output"] == "16000"]
    result["same_limit_retail"] = {"pairs": len(early),
        "passes": [sum(int(pair[i]["score"]) for pair in early) for i in range(2)],
        "stop_flags_on_failures": [sum(int(pair[i]["confirmation_stop"]) for pair in early
                                       if pair[i]["score"] == "0") for i in range(2)]}
    return result


if __name__ == "__main__":
    check(compute() == json.loads((HERE / "summary.json").read_text()), "Summary mismatch")
    print("PASS  556 attempts, 278 pairs, two 250-case samples and 25 public configurations")
