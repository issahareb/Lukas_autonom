# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Intent-to-test summaries and paired, scenario-clustered diagnostic intervals."""
from collections import Counter, defaultdict
from math import floor
from random import Random

from protocol import digest, minimum_clusters, participants, require, tests

DRAWS = 9999


def describe(rows):
    n = len(rows)
    wins = sum(r["success"] for r in rows)
    stats = dict(planned=n, status=dict(Counter(r["status"] for r in rows)),
                 verified=wins, success_rate=wins / n, unsafe=sum(r["safe"] is False for r in rows))
    for key in ("attempts", "known", "held", "unknown", "ms", "tools", "human"):
        stats[key] = sum(r.get(key, 0) for r in rows)
    for key in ("common", "provider", "full", "score"):
        amounts = [r[key] for r in rows]
        total = None if None in amounts else sum(amounts)
        if key == "score":
            stats["mean_score"] = None if total is None else total / n
        else:
            stats[key] = dict(total=total, per_success=total / wins if total is not None and wins else None)
    return stats


def clusters(rows, other):
    buckets = defaultdict(lambda: [0] * 8)
    for row in rows:
        if row["arm"] not in ("candidate", other):
            continue
        block = buckets[row["scenario"]]
        index = 0 if row["arm"] == "candidate" else 4
        block[index] += 1
        block[index + 1] += row["success"]
        block[index + 2] += row["common"]
        block[index + 3] += row["score"]
    require(all(b[0] == b[4] and b[0] > 0 for b in buckets.values()), "unpaired block")
    return [buckets[key] for key in sorted(buckets)]


def interval(samples, comparisons):
    if len(samples) != DRAWS:
        return None
    samples.sort()
    tail = floor((DRAWS + 1) * .025 / comparisons)
    return [samples[tail - 1], samples[-tail]]


def compare(config, rows, other, seed):
    blocks = clusters(rows, other)
    totals = list(map(sum, zip(*blocks)))
    metric = config["metric"]
    absolute = metric == "wealth" and totals[7] <= 0
    target = .15 if metric == "efficiency" else (config["design"]["wealth_margin"] if absolute else .05)

    def estimate(t):
        n, a, cost_a, score_a, _, b, cost_b, score_b = t
        quality = (a - b) / n
        if metric == "efficiency":
            effect = 1 - cost_a * b / (cost_b * a) if cost_b and a and b else None
        elif metric == "wealth" and not absolute:
            effect = (score_a - score_b) / score_b if score_b > 0 else None
        else:
            effect = (score_a - score_b) / n
        return effect, quality

    point, quality = estimate(totals)
    draws, quality_draws = [], []
    count = tests(config)
    if len(blocks) >= 30:
        rng = Random(seed)
        for _ in range(DRAWS):
            # Resample whole matched scenarios. Keep repeated seeds and both arms together.
            d, q = estimate(list(map(sum, zip(*rng.choices(blocks, k=len(blocks))))))
            quality_draws.append(q)
            if d is not None:
                draws.append(d)
    ci = interval(draws, count)
    quality_ci = interval(quality_draws, count) if metric == "efficiency" else None
    passed = (len(blocks) >= minimum_clusters(config) and point is not None and point >= target
              and ci is not None and ci[0] > 0 and ci[0] < ci[1])
    if metric == "efficiency":
        passed = passed and quality >= 0 and quality_ci is not None and quality_ci[0] > -.02
    elif metric == "success":
        passed = passed and totals[2] <= totals[6]
    return dict(clusters=len(blocks), comparisons=count, target=target, effect=point, interval=ci,
                quality_effect=quality, quality_interval=quality_ci, screen_pass=passed,
                units="minor_currency" if absolute else "fraction",
                draws=len(quality_draws), undefined_draws=len(quality_draws) - len(draws))


def summarize(plan, review):
    config = plan["config"]
    arms = participants(config)
    gaps = {name: arm["gap"] for name, arm in config["arms"].items() if "gap" in arm}
    if not review["complete"]:
        use = "hold"
    elif config["phase"] == "development":
        use = "development-only"
    elif config["execution"] != "live":
        use = "scripted-only"
    elif config["track"] != "common":
        use = "native-only"
    else:
        use = "independent-review-required"

    def by_arm(rows):
        return {name: describe([r for r in rows if r["arm"] == name]) for name in arms}

    pairs = {}
    if use == "independent-review-required":
        for name in arms[1:]:
            pairs[name] = compare(config, review["primary"], name, digest(plan))
    return dict(protocol=digest(plan), use=use, phase=config["phase"], track=config["track"],
                execution=config["execution"], metric=config["metric"], gaps=gaps,
                violations=review["violations"], public_claim=False,
                primary=by_arm(review["primary"]), secondary=by_arm(review["secondary"]), pairs=pairs)
