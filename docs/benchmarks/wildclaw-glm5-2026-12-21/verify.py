# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Offline cross-check of the two WildClawBench score tables."""
import csv
import json
from collections import Counter
from decimal import Decimal as D
from pathlib import Path

HERE = Path(__file__).resolve().parent


def read(path):
    with path.open(encoding="utf-8", newline="") as stream:
        return list(csv.DictReader(stream))


def check(ok, label):
    if not ok:
        raise ValueError(label)


def compute():
    rows = read(HERE / "results.csv")
    old = read(HERE.parent / "wildclaw-glm5-2026-12-20" / "results.csv")
    check(len(old) == len(rows) == 60, "Expected 60 results")
    check(len({r["harbor_checksum"] for r in rows}) == len({r["task"] for r in rows}) == 60,
          "Duplicate task or checksum")
    totals = Counter()
    for i, (r, previous) in enumerate(zip(rows, old, strict=True), 1):
        check(i == int(r["id"]) and all(r[k] == previous[k] for k in
              ("id", "task", "deadline_seconds", "harbor_checksum")), f"Drift on {i}")
        check(r["previous_score"] == previous["run2_score"] and 0 <= D(r["score"]) <= 1, i)
        check(r["timed_out"] in {"0", "1"} and r["modality"] in {"pure-text", "multimodal"}, i)
        for k in list(rows[0])[8:]:
            value = int(r[k])
            check(value >= 0, (i, k))
            totals[k] += value
        check(int(r["reported_cached_input"]) <= int(r["agent_input"]), i)
        check(int(r["search_micro_usd"]) == 5000 * int(r["search_calls"]), i)
    check(totals["missing_cache_calls"] == 0, "Cache coverage changed")
    costs = sum(totals[k + "_micro_usd"] for k in ("agent", "judge", "audio", "vision", "image"))
    totals["settled_micro_usd"] = costs
    totals["including_search_micro_usd"] = costs + totals["search_micro_usd"]
    totals["upper_micro_usd"] = totals["including_search_micro_usd"] + totals["unresolved_cap_micro_usd"]
    check(totals["upper_micro_usd"] <= 20_000_000, "Accounting limit")
    groups = {}
    for category in ("all", "pure-text", "multimodal", "01", "02", "03", "04", "05", "06"):
        items = [r for r in rows if category in ("all", r["modality"], r["task"][:2])]
        current = [D(r["score"]) for r in items]
        prior = [D(r["previous_score"]) for r in items]
        groups[category] = {
            "count": len(items), "zeros": current.count(0), "ones": current.count(1),
            "points": str(sum(current)), "previous_points": str(sum(prior)),
            "percent": f"{sum(current)*100/len(items):.3f}",
            "previous_percent": f"{sum(prior)*100/len(items):.3f}",
            "higher": sum(x > y for x, y in zip(current, prior)),
            "same": sum(x == y for x, y in zip(current, prior)),
            "lower": sum(x < y for x, y in zip(current, prior)),
        }
    return {"groups": groups, "accounting": dict(totals),
            "timeouts": [int(r["id"]) for r in rows if r["timed_out"] == "1"]}


if __name__ == "__main__":
    check(compute() == json.loads((HERE / "summary.json").read_text()), "Summary mismatch")
    print("PASS  60 distinct tasks, paired scores, timeouts, tokens and cost bounds")
