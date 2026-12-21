# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Separate reported dollars from one fixed DeepSeek comparison tariff."""
import math

from sealed_patch import require

# USD per million fresh, cached, generated tokens: 0.30, 0.006, 1.20.
# The historical table has no separate cache-write rate.
NANO_USD_PER_TOKEN = {"input": 300, "cacheRead": 6, "output": 1200}


def valid_count(value):
    return type(value) is int and 0 <= value <= 2**53 - 1


def validate_usage(usage):
    require(isinstance(usage, dict), "Invalid usage")
    for field in ("input", "cacheRead", "cacheWrite", "output"):
        require(usage.get(field) is None or valid_count(usage[field]), "Invalid token count")
    for field in ("knownCostUsd", "costUsd"):
        value = usage.get(field)
        require(value is None or (type(value) in (float, int) and math.isfinite(value) and value >= 0),
                "Invalid model price")
    count = usage.get("attempts")
    require("attempts" not in usage or valid_count(count) and count > 0, "Invalid attempt count")
    for key in ("unpriced", "unmeasured", "incompleteCache", "errors"):
        if key in usage:
            require(valid_count(usage[key]) and (count is None or usage[key] <= count), "Invalid coverage count")
    if usage.get("costUsd") is not None:
        require(not usage.get("unpriced") and
                (usage.get("knownCostUsd") is None or
                 math.isclose(usage["knownCostUsd"], usage["costUsd"], rel_tol=1e-14)),
                "Inconsistent cost receipt")


def summarize(records, expected, resolved, complete, *, comparable=True):
    """Include every outcome in the numerator. Never price a missing measurement at zero."""
    require(0 <= resolved <= expected and len(records) <= expected and expected > 0, "Invalid cost denominator")
    for usage in records:
        validate_usage(usage)
    amounts = [u["costUsd"] for u in records if u.get("costUsd") is not None]
    known = [u.get("knownCostUsd") if u.get("knownCostUsd") is not None else u.get("costUsd") for u in records
             if not (u.get("attempts") and u["attempts"] == u.get("unpriced"))]
    known = [value for value in known if value is not None]
    covered = comparable and len(records) == expected
    provider = math.fsum(amounts) if covered and len(amounts) == expected else None
    tokens = {}
    for key in (*NANO_USD_PER_TOKEN, "cacheWrite"):
        missing = "incompleteCache" if key.startswith("cache") else "unmeasured"
        tokens[key] = (sum(row[key] for row in records) if covered and
                       all(row.get(key) is not None and not row.get(missing) for row in records) else None)
    normalized = None
    if all(tokens[key] is not None for key in NANO_USD_PER_TOKEN) and tokens["cacheWrite"] == 0:
        nanos = sum(rate * tokens[key] for key, rate in NANO_USD_PER_TOKEN.items())
        normalized = nanos / 1_000_000_000
    return dict(knownCostUsd=math.fsum(known) if known else None, reportedTaskCosts=len(amounts),
                reportedCostUsd=provider, referenceCostUsd=normalized, tokens=tokens,
                reportedPerResolvedUsd=(provider / resolved if complete and resolved and provider is not None else None),
                referencePerResolvedUsd=(normalized / resolved if complete and resolved and normalized is not None else None))
