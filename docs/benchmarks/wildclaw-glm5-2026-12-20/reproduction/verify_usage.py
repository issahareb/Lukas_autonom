"""Reconcile Run 2 public aggregates. No network or provider authentication."""
import csv
from collections import Counter, defaultdict
from decimal import Decimal
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent


def require(ok, label):
    if not ok:
        raise ValueError(label)


def verify():
    cfg = json.loads((HERE / "config.json").read_bytes())
    for name, key in [("usage.csv", "usage_sha256"), ("lukas_harbor.py", "adapter_sha256")]:
        require(hashlib.sha256((HERE / name).read_bytes()).hexdigest() == cfg[key], name)
    with (HERE.parent / "results.csv").open() as source:
        rows = list(csv.DictReader(source))
    require(len(rows) == 60 and {int(r["id"]) for r in rows} == set(range(1, 61)), "task list")
    sums = defaultdict(Counter)
    charges = Counter()
    types = Counter()
    replaced = set()
    with (HERE / "usage.csv").open() as source:
        for record in csv.DictReader(source):
            task = int(record["task_id"])
            kind = record["kind"]
            group = record["attempt"]
            require(1 <= task <= 60 and kind in ("agent", "judge", "audio"), "scope")
            require(kind != "audio" or task == 41, "audio scope")
            require(group in ("counted", "superseded"), "unknown attempt")
            if group == "superseded":
                replaced.add(task)
            counts = sums[task]
            counts["run2_calls"] += 1
            types[kind] += 1
            i, c, o = (int(record[k]) for k in ("input", "cached", "output"))
            usd = Decimal(record["usd"])
            require(0 <= c <= i and o >= 0 and usd.is_finite() and usd >= 0, "usage")
            charges[group] += usd
            if kind == "agent":
                counts.update(glm_input=i, glm_cached_input=c, glm_output=o, glm_usd=usd)
                if group == "counted":
                    counts["agent_calls"] += 1
            else:
                counts["grader_usd"] += usd
    require(types == {"agent": 2428, "judge": 65, "audio": 1}, "request totals")
    require(replaced == set(cfg["replacement_ids"]), "replacement attempts")
    for row in rows:
        number = int(row["id"])
        require(int(row["run2_attempts"]) == 1 + (number in replaced), "attempt count")
        require(sums[number]["agent_calls"] > 0, "missing counted attempt")
        for field in ("run2_calls", "glm_input", "glm_cached_input", "glm_output", "glm_usd", "grader_usd"):
            require(sums[number][field] == Decimal(row[field]), (number, field))
    print("PASS 60 tasks, 2494 calls. Reported USD", sum(charges.values()),
          "including superseded attempts", charges["superseded"])


if __name__ == "__main__":
    verify()
