# SPDX-License-Identifier: AGPL-3.0-only
"""Recompute the reported aggregates offline with the Python standard library."""

import csv
import hashlib
import io
from collections import Counter
from decimal import Decimal
from pathlib import Path


def check(condition, message):
    if not condition:
        raise ValueError(message)


# Pin the first published task table (de111daf). Totals alone allow a pair of
# verdicts to be exchanged within the same split without changing any score.
data = Path(__file__).with_name("results.csv").read_bytes().replace(b"\r\n", b"\n")
check(hashlib.sha256(data).hexdigest() ==
      "7471defb94dd383ba0998e364f277d09a605edb2ae35ba27ccaa757e1f5a84e6",
      "Task records differ from the published results.csv at de111daf")
rows = list(csv.DictReader(io.StringIO(data.decode("utf-8"), newline="")))

ids = [r["instance_id"] for r in rows]
check(len(ids) == len(set(ids)) == 350, "Expected 350 unique tasks")
for group, expected in [
    (ids[:50], "4fe0948cceaedfedc06075975e42540641cae4854a3d043507afd4b93d2f1970"),
    (ids[50:], "8fa3330706b6140895176754142f63b8564a2c99c2f58ff8c26dd43168be5320"),
]:
    task_list = ("\n".join(group) + "\n").encode()
    check(hashlib.sha256(task_list).hexdigest() == expected, "Unexpected task list")

scores = ("initial", "reviewed", "technical")
for row in rows:
    values = tuple(row[k] for k in scores)
    allowed = {
        "original": {("0", "0", "0"), ("1", "1", "1")},
        "rechecked": {("0", "0", "0"), ("0", "1", "1")},
        "parser": {("0", "0", "1")},
        "recovered": {("", "", "1")},
    }
    check(values in allowed[row["evidence"]], row["instance_id"])

counts = Counter(r["evidence"] for r in rows)
check(counts == dict(original=334, rechecked=11, parser=2, recovered=3), "Evidence counts")
for group, expected in [(rows[:50], [35, 38, 38]), (rows[50:], [235, 239, 244]),
                        (rows, [270, 277, 282])]:
    totals = [sum(r[k] == "1" for r in group) for k in scores]
    check(totals == expected, "Score mismatch")
    print(len(group), "tasks", dict(zip(scores, totals)))

fields = ("requests", "uncached_input", "cached_input", "output")
usage = [sum(int(r[k]) for r in rows) for k in fields]
check(usage == [17205, 30825850, 619190510, 9509741], "Usage mismatch")
rates = [Decimal(x) for x in ("0.30", "0.006", "1.20")]
formula = sum(count * rate for count, rate in zip(usage[1:], rates)) / 1_000_000
estimated = sum(Decimal(r["estimated_usd"]) for r in rows)
check(estimated == Decimal("16.0686"), "Rounded cost mismatch")
check(formula == Decimal("24.37458726"), "Reference cost mismatch")
print("Rounded task costs (USD)", estimated)
print("Reference price (USD)", formula)
