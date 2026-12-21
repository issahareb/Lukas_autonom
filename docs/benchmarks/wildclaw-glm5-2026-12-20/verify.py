# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Recompute the public summary offline. No grader execution or network access."""
import csv
import hashlib
import io
import json
import re
from decimal import Decimal as D
from pathlib import Path


def check(ok, label):
    if not ok:
        raise ValueError(label)


data = Path(__file__).with_name("results.csv").read_bytes()
check(hashlib.sha256(data).hexdigest() == "279da206427a043c192975e804664e0d7590fd4c54bac326e19dac579513caab", "unexpected results.csv")
rows = list(csv.DictReader(io.StringIO(data.decode("utf-8"))))
check([int(r["id"]) for r in rows] == list(range(1, 61)), "task sequence")
check(len({r["task"] for r in rows}) == 60, "duplicate task")
check(all(re.fullmatch(r"[a-f0-9]{64}", r["harbor_checksum"]) for r in rows), "task checksum format")
check([int(r["id"]) for r in rows if r["run2_attempts"] == "2"] == [1, 5, 14, 15, 42], "replacement set")
for r in rows:
    check(r["run2_attempts"] in ("1", "2"), "attempt count")
    check(0 <= int(r["glm_cached_input"]) <= int(r["glm_input"]), "cache count")
    for k in ("run1_score", "run2_score"):
        check(0 <= D(r[k]) <= 1, "invalid score")


def total(key):
    return sum(D(r[key]) for r in rows)


def mean(key, omit=()):
    values = [D(r[key]) for r in rows if int(r["id"]) not in omit]
    return (100 * sum(values) / len(values)).quantize(D("0.0001"))


check(mean("run1_score") == D("33.0450"), "run 1 mean")
check(mean("run2_score") == D("46.5080"), "run 2 mean")
check(total("glm_usd") + total("grader_usd") == D("9.5019199110"), "reported charges")
check(total("run2_calls") == 2494, "call count")


def audio_control(key, translation, audio, visual):
    # Both observed transcript components are zero. Keep 59 tasks unchanged.
    task = rows[40]
    check(task["task"].endswith("_video_en_to_zh_dub"), "audio task")
    other = D(translation) + D(visual)
    observed = ((other + 3 * D(audio)) / 7).quantize(D("0.0001"))
    check(observed == D(task[key]), "audio components")
    zero = (other / 7).quantize(D("0.0001"))
    return ((total(key) - observed + zero) * 100 / 60).quantize(D("0.0001"))


summary = {
    "harness": "L.U.K.A.S.",
    "model": "z-ai/glm-5",
    "status": "self-reported Harbor run with disclosed deviations",
    "measured_source": "7e705b643a7e0216c6170c5525a2c984df5ecc42",
    "tasks": len(rows),
    "run1_percent": str(mean("run1_score")),
    "run2_percent": str(mean("run2_score")),
    "run2_without_audio_task_percent": str(mean("run2_score", (41,))),
    "run2_without_replacements_percent": str(mean("run2_score", (1, 5, 14, 15, 42))),
    "simulated_audio_failure_percent": {
        "run1": str(audio_control("run1_score", "0.96", "0.67", "0.91")),
        "run2": str(audio_control("run2_score", "0.90", "0.82", "1.00")),
    },
    "run2_zero_scores": sum(D(r["run2_score"]) == 0 for r in rows),
    "run2_all_attempts": {k: str(total(k)) for k in list(rows[0])[6:]},
    "run2_usd": str(total("glm_usd") + total("grader_usd")),
    "scores": {r["task"]: r["run2_score"] for r in rows},
}


def unique_fields(pairs):
    result = dict(pairs)
    check(len(result) == len(pairs), "duplicate summary key")
    return result


published = json.loads(Path(__file__).with_name("summary.json").read_text(encoding="utf-8"),
                       object_pairs_hook=unique_fields)
check(json.dumps(summary, sort_keys=True) == json.dumps(published, sort_keys=True),
      "summary.json differs from the original task records")
print(json.dumps(summary, indent=2))
