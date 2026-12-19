# SPDX-License-Identifier: AGPL-3.0-only
"""Recompute the dynamic Grok 4.7 comparison from published per-decision counts.

No network, provider SDK, inference or write access required. The table contains
reported grades. These checks cannot authenticate charges or rescore answers.
"""
from collections import Counter, defaultdict
import csv
import hashlib
from itertools import permutations
import math
from pathlib import Path
import random
from statistics import median

DIGEST = "6c4fd201b96d1ed926620c1f1cc05e67651e5701be5940e48134e48b2be2384c"
ARMS = ("native", "simple", "lukas")
GROUPS = ("linked", "branch", "update")
FIELDS = ("case group template arm passed outcome calls reads input cached "
          "output reasoning ticks ms").split()
DOLLAR = 10_000_000_000


def require(condition, message):
    if not condition:
        raise ValueError(message)


def parse(text):
    rows = csv.reader(text.splitlines(), strict=True)
    require(next(rows, None) == FIELDS, "Unexpected header")
    cases = defaultdict(dict)
    for i, cells in enumerate(rows):
        row = dict(zip(FIELDS, cells, strict=True))
        number = i // 3 + 1
        arm = row["arm"]
        case = cases[number]
        require(row["case"] == str(number) and arm in ARMS and arm not in case,
                f"Bad case or arm at decision {i + 1}")
        require(row["group"] in GROUPS and row["template"] in tuple("ABCDEFGHIJ"),
                f"Bad label at case {number}")
        for key in ["passed", *FIELDS[6:]]:
            require(row[key].isdigit(), f"Bad {key} at case {number}")
            row[key] = int(row[key])
        require(row["outcome"] in ("pass", "wrong_value", "unexpected_null", "read_as_text")
                and row["passed"] == int(row["outcome"] == "pass"),
                f"Inconsistent grade at case {number}")
        require(0 < row["calls"] <= 8 and 0 < row["reads"] <= 24
                and row["cached"] <= row["input"] and row["reasoning"] <= row["output"],
                f"Inconsistent counts at case {number}")
        # USD per million tokens: 2 new input, 0.50 cached input, 6 output.
        ticks = ((row["input"] - row["cached"]) * 20_000
                 + row["cached"] * 5_000 + row["output"] * 60_000)
        require(ticks == row["ticks"] > 0, f"Inconsistent fees at case {number}")
        case[arm] = row
    require(len(cases) == 90, "Expected 90 paired cases")
    for number, case in cases.items():
        require(set(case) == set(ARMS) and
                len({(r["group"], r["template"]) for r in case.values()}) == 1,
                f"Bad pairing at case {number}")
    cases = list(cases.values())
    orders = set(permutations(ARMS))
    for pos in range(0, 90, 6):
        block = cases[pos:pos + 6]
        require({tuple(c) for c in block} == orders and
                Counter(c["lukas"]["group"] for c in block) == dict.fromkeys(GROUPS, 2),
                "Unbalanced six-case block")
    for group in GROUPS:
        part = subset(cases, group)
        require(Counter(map(tuple, part)) == dict.fromkeys(orders, 5) and
                Counter(c["lukas"]["template"] for c in part) == dict.fromkeys("ABCDEFGHIJ", 3),
                f"Unbalanced {group} group")
    return cases


def subset(cases, *groups):
    return [c for c in cases if c["lukas"]["group"] in groups]


def totals(cases, arm):
    return tuple(sum(c[arm][key] for c in cases) for key in ("ticks", "passed"))


def saving(cost, correct, other_cost, other_correct):
    require(min(cost, other_cost, correct, other_correct) > 0, "Undefined cost per pass")
    return 100 * (1 - cost * other_correct / (other_cost * correct))


def intervals(cases, other, unit):
    # Preserve the order of the first observation of each block.
    blocks = defaultdict(list)
    for case in cases:
        blocks[case["lukas"][unit]].append(case)
    items = [(*totals(group, "lukas"), *totals(group, other), len(group))
             for group in blocks.values()]
    rng = random.Random(8227)
    fees, quality = [], []
    for _ in range(10_000):
        sample = rng.choices(items, k=len(items))
        ca, pa, cb, pb, size = map(sum, zip(*sample))
        fees.append(saving(ca, pa, cb, pb))
        quality.append(100 * (pa - pb) / size)

    def bounds(values):
        values.sort()
        return values[249], values[9749]

    return bounds(fees), bounds(quality)


def describe(title, cases, uncertainty=False):
    print(f"\n{title} ({len(cases)} cases)")
    for arm in ARMS:
        cost, hits = totals(cases, arm)
        calls = sum(c[arm]["calls"] for c in cases)
        times = sorted(c[arm]["ms"] for c in cases)
        p95 = times[math.ceil(0.95 * len(times)) - 1]
        print(f"  {arm:6}  {hits} passes   {calls:3} calls   USD {cost / DOLLAR:.6f}"
              f"   USD {cost / (DOLLAR * hits):.6f}/pass   "
              f"median {median(times) / 1000:.2f} s   p95 {p95 / 1000:.2f} s")
    for other in ("simple", "native"):
        a = totals(cases, "lukas")
        b = totals(cases, other)
        print(f"  Savings vs {other}: {saving(*a, *b):+.2f}%   "
              f"pass difference {100 * (a[1] - b[1]) / len(cases):+.2f} pp")
        if uncertainty:
            for unit in ("case", "template"):
                (lo, hi), (a_lo, a_hi) = intervals(cases, other, unit)
                print(f"    {unit:8}  {lo:+.2f}% to {hi:+.2f}%   "
                      f"pass difference {a_lo:+.2f} to {a_hi:+.2f} pp")


def main():
    path = Path(__file__).with_name("decisions.csv")
    require(path.is_file() and not path.is_symlink(), "Expected a regular CSV file")
    data = path.read_bytes().replace(b"\r\n", b"\n")
    require(hashlib.sha256(data).hexdigest() == DIGEST, "CSV checksum mismatch")
    cases = parse(data.decode("ascii"))
    primary = subset(cases, "branch", "update")
    describe("Primary selection", primary, True)
    describe("All cases", cases, True)
    for group in GROUPS:
        describe(group, subset(cases, group))
    new = cases[29:]
    describe("Previously unsubmitted selection and update cases", subset(new, "branch", "update"))
    print("\nRestart by initial exposure. Each entry is passes followed by total USD.")
    for name, group in [("First 28", cases[:28]), ("Case 29", cases[28:29]),
                        ("Remaining 61", new), ("New linked", subset(new, "linked")),
                        ("New branch", subset(new, "branch")), ("New update", subset(new, "update"))]:
        print(f"  {name:12}", end="")
        for arm in ARMS:
            ticks, hits = totals(group, arm)
            print(f" {arm} {hits}/{len(group)} {ticks / DOLLAR:.6f}", end="")
        print()
    print()
    for arm in ARMS:
        print(arm, dict(Counter(c[arm]["outcome"] for c in cases)))
    total = sum(totals(cases, arm)[0] for arm in ARMS)
    calls = sum(row["calls"] for case in cases for row in case.values())
    print(f"Restart only. {calls} calls, USD {total / DOLLAR:.6f}. Grades supplied by the authors.")


if __name__ == "__main__":
    main()
