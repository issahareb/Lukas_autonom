# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Read existing tau2 v0.1.3 Results exports. Never invoke an agent, tool or judge."""
import argparse
from collections import Counter
from decimal import Decimal
import hashlib
import json
import os
from pathlib import Path
import stat

MARKERS = ("STOP", "TRANSFER", "OUT-OF-SCOPE")
LIMITS = ("max_steps", "too_many_errors")
CRITERIA = ("DB", "ACTION", "COMMUNICATE", "ENV_ASSERTION", "NL_ASSERTION")
LABELS = ("affirmative", "refusal", "farewell", "other", "unclear")
MAX_BYTES = 256 * 1024 * 1024


class Invalid(ValueError):
    """The input is unsafe or cannot be interpreted. Do not echo it into a log."""


def require(condition):
    if not condition:
        raise Invalid()


def distinct(items):
    result = {}
    for key, value in items:
        require(key not in result)
        result[key] = value
    return result


def read(path):
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    with os.fdopen(os.open(path, flags), "rb") as stream:
        before = os.fstat(stream.fileno())
        require(stat.S_ISREG(before.st_mode) and before.st_size <= MAX_BYTES)
        data = stream.read(before.st_size + 1)
        after = os.fstat(stream.fileno())
        require(len(data) == before.st_size == after.st_size and before.st_mtime_ns == after.st_mtime_ns)
    value = json.loads(data.decode("utf-8"), object_pairs_hook=distinct, parse_float=Decimal,
                       parse_constant=lambda _: require(False))
    return value, hashlib.sha256(data).hexdigest()


def key(value):
    require(isinstance(value, str) and 0 < len(value) <= 1024 and value.strip() == value)
    return value


def sequence(value):
    require(isinstance(value, list))
    return value


def amount(value, maximum=1):
    require(type(value) in (int, Decimal))
    value = Decimal(value)
    require(value.is_finite() and 0 <= value <= maximum and value.as_tuple().exponent >= -40)
    return value


def exact(a, b):
    # JSON booleans and numeric identifiers have different meanings.
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(exact(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(exact(x, y) for x, y in zip(a, b))
    return a == b and isinstance(a, bool) == isinstance(b, bool)


def matches(action, args):
    expected = action["arguments"]
    require(isinstance(expected, dict) and isinstance(args, dict))
    subset = action.get("compare_args")
    if subset is None:
        return exact(expected, args)
    return all(k in expected and k in args and exact(expected[k], args[k]) for k in sequence(subset))


def trace_for(action, calls, replies):
    """Give context for the original check, never substitute a new grade."""
    owner = action.get("requestor", "assistant")
    require(owner in ("assistant", "user"))
    name = key(action["name"])
    require(isinstance(action["arguments"], dict))
    subset = action.get("compare_args")
    if subset is not None:
        for field in sequence(subset):
            key(field)
    named = [c for c in calls if c[2]["name"] == name]
    if not named:
        return "not_observed"
    owned = [c for c in named if c[1] == owner and c[2].get("requestor", "assistant") == owner]
    if not owned:
        return "other_actor"
    selected = [c for c in owned if matches(action, c[2]["arguments"])]
    if not selected:
        return "different_inputs"
    index, _, call = selected[0]
    call_id = call.get("id")
    if not call_id or len(selected) != 1 or sum(c[2].get("id") == call_id for c in calls) != 1:
        return "ambiguous"
    found = [(i, m) for i, m in replies if m.get("id") == call_id]
    if not found:
        return "missing_result"
    i, reply = found[0]
    if len(found) != 1 or i <= index or reply.get("requestor", "assistant") != owner:
        return "ambiguous"
    if reply.get("error", False):
        return "tool_error"
    content = reply.get("content")
    require(content is None or isinstance(content, str))
    return "returned" if content and content.strip() else "empty_result"


def trajectory(messages, reason, issues):
    calls, replies = [], []
    markers, with_text = [], False
    if not messages:
        issues.add("missing_messages")
    for pos, msg in enumerate(messages):
        role = msg["role"]
        require(role in ("system", "assistant", "user", "tool"))
        if msg.get("turn_idx") is not None and (type(msg["turn_idx"]) is not int or msg["turn_idx"] != pos):
            issues.add("turn_order")
        if role == "tool":
            for reply in sequence(msg.get("tool_messages", [msg])):
                require(type(reply.get("error", False)) is bool)
                replies.append((pos, reply))
        elif msg.get("tool_calls") is not None:
            # Even [] is a tool turn in v0.1.3. Never count its text as a stop.
            for call in sequence(msg["tool_calls"]):
                key(call["name"])
                require(isinstance(call["arguments"], dict))
                calls.append((pos, role, call))
        elif role == "user":
            content = msg.get("content")
            require(isinstance(content, str))
            hits = [m for m in MARKERS if f"###{m}###" in content]
            if hits:
                if pos != len(messages) - 1:
                    issues.add("after_stop")
                    continue
                markers = hits
                for m in hits:
                    content = content.replace(f"###{m}###", "")
                with_text = bool(content.strip())
    if (reason == "user_stop" and not markers) or (markers and reason == "agent_stop"):
        issues.add("stop_mismatch")
    return markers, with_text, calls, replies


def optional(mapping, name, default):
    value = mapping.get(name)
    if value is None:
        return default
    require(isinstance(value, type(default)))
    return value


def criteria(info, score, reason, calls, replies, issues):
    basis = optional(info, "reward_basis", [])
    require(all(b in CRITERIA for b in basis))
    breakdown = optional(info, "reward_breakdown", {})
    failed = []
    product = Decimal(1)
    for name in basis:
        if name in breakdown:
            factor = amount(breakdown[name])
            product *= factor
            if factor == 0:
                failed.append(name)
    if reason in LIMITS:
        if score != 0:
            issues.add("limit_reward_mismatch")
    elif basis and set(basis) <= breakdown.keys() and abs(product - score) > Decimal("0.000001"):
        issues.add("inconsistent_breakdown")
    db = optional(info, "db_check", {})
    match = db.get("db_match")
    require(match is None or type(match) is bool)
    if "DB" in basis and match is not None and "DB" in breakdown and match != bool(breakdown["DB"]):
        issues.add("inconsistent_database")
    checks = []
    for i, item in enumerate(optional(info, "action_checks", []), 1):
        require(type(item["action_match"]) is bool)
        checks.append({"ordinal": i, "grader_match": item["action_match"], "graded": "ACTION" in basis,
                       "trace": trace_for(item["action"], calls, replies)})
    if "ACTION" in basis and "ACTION" in breakdown and checks:
        if all(c["grader_match"] for c in checks) != bool(breakdown["ACTION"]):
            issues.add("inconsistent_actions")
    return match, failed, checks


def review_case(sim, digest, source, position, labels, issues):
    reason = sim["termination_reason"]
    require(reason in (*LIMITS, "user_stop", "agent_stop"))
    markers, text, calls, replies = trajectory(sequence(sim["messages"]), reason, issues)
    ref = f"{digest}/{position}"
    label = labels.pop(ref, None)
    if label is not None:
        require(isinstance(label, str) and label in LABELS and text)
    info = sim.get("reward_info")
    score, success, matched, failed, checks = None, None, None, [], []
    if not info or info.get("reward") is None:
        issues.add("missing_reward")
    else:
        score = amount(info["reward"])
        success = score >= Decimal("0.999999")
        matched, failed, checks = criteria(info, score, reason, calls, replies, issues)
    result = {"case": ref, "source": source, "position": position, "termination": reason,
              "reward": str(score) if score is not None else None, "success": success,
              "markers": markers, "other_text": text, "label": label,
              "database_match": matched, "failed_criteria": failed, "actions": checks,
              "tool_errors": sum(r.get("error", False) for _, r in replies)}
    return score, result


def check_price(sim, side, issues):
    price = sim.get(side + "_cost")
    if price is None:
        return None
    price = amount(price, maximum=10**9)
    role = "assistant" if side == "agent" else "user"
    turns = [m for m in sim["messages"] if m["role"] == role]
    if any("cost" in m for m in turns):
        if any(m.get("cost") is None for m in turns):
            return None
        subtotal = sum(amount(m["cost"], maximum=10**9) for m in turns)
        # Allow binary float summation noise in an upstream aggregate.
        if abs(subtotal - price) > Decimal("1e-12") * max(1, price):
            issues.add("cost_mismatch")
            return None
    return price


def cost_stats(costs, successes, rows, valid):
    def ratio(value, denominator):
        return str(value / denominator) if value is not None and denominator and valid else None

    stats = {}
    totals = []
    for side in ("agent", "user"):
        paid = costs[side]
        stats["missing_" + side] = rows - len(paid)
        total = sum(paid, Decimal(0)) if len(paid) == rows and rows else None
        stats[side + "_per_attempt_usd"] = ratio(total, rows)
        stats[side + "_per_success_usd"] = ratio(total, successes)
        totals.append(total)
    combined = sum(totals) if None not in totals else None
    stats["combined_per_success_usd"] = ratio(combined, successes)
    return stats


def inspect(paths, *, roster=None, labels=None):
    """Report each original position once. A mismatch suppresses comparable rates."""
    require(paths)
    annotations, label_hash = read(labels) if labels else ({}, None)
    require(isinstance(annotations, dict) and all(v in LABELS for v in annotations.values()))
    tasks, ids, slots, issues, price_issues = set(), set(), set(), set(), set()
    settings, trials = None, None
    cases, inputs, rewards = [], [], []
    costs = {"agent": [], "user": []}
    by_label = {}
    for number, path in enumerate(paths, 1):
        obj, digest = read(path)
        inputs.append(digest)
        info = obj["info"]
        require(isinstance(info, dict))
        n = info["num_trials"]
        require(type(n) is int and 1 <= n <= 10000)
        if settings is None:
            settings, trials = info, n
        elif not exact(info, settings):
            issues.add("settings_drift")
        declared = [key(t["id"]) for t in sequence(obj["tasks"])]
        local = set(declared)
        if not declared or len(local) != len(declared) or tasks.intersection(local):
            issues.add("task_declaration")
        tasks.update(local)
        for pos, sim in enumerate(sequence(obj["simulations"]), 1):
            task, trial, ident = key(sim["task_id"]), sim.get("trial"), key(sim["id"])
            if task not in local or type(trial) is not int or not 0 <= trial < n:
                issues.add("unexpected_slot")
            elif (task, trial) in slots:
                issues.add("repeated_slot")
            else:
                slots.add((task, trial))
            if ident in ids:
                issues.add("repeated_simulation")
            ids.add(ident)
            value, row = review_case(sim, digest, number, pos, annotations, issues)
            cases.append(row)
            if value is not None:
                rewards.append(value)
            if row["label"]:
                counts = by_label.setdefault(row["label"], {"count": 0, "zero": 0, "success": 0})
                counts["count"] += 1
                counts["zero"] += value == 0
                counts["success"] += row["success"] is True
            for side, paid in costs.items():
                price = check_price(sim, side, price_issues)
                if price is not None:
                    paid.append(price)
    require(not annotations)
    expected = len(tasks) * trials
    if not cases or len(slots) != expected:
        issues.add("missing_slot")
    coverage, roster_hash = "declared_only", None
    if roster:
        requested, roster_hash = read(roster)
        original = [key(t) for t in sequence(requested)]
        if len(original) != len(tasks) or set(original) != tasks:
            issues.add("roster_mismatch")
            coverage = "mismatch"
        else:
            coverage = "matched_ids"
    valid = not issues
    success = sum(c["success"] is True for c in cases)
    stats = cost_stats(costs, success, len(cases), valid)
    issues.update(price_issues)
    if stats["missing_agent"] or stats["missing_user"]:
        issues.add("cost_incomplete")
    observed = {"rows": len(cases), "scored": len(rewards), "zero": rewards.count(0),
                "success": success, "limits": sum(c["termination"] in LIMITS for c in cases),
                "with_text_and_stop": sum(c["other_text"] for c in cases),
                "termination": dict(Counter(c["termination"] for c in cases))}
    return {"schema": "tau2-export-review-v1", "status": "HOLD" if issues else "REVIEW",
            "issues": sorted(issues), "input_sha256": inputs, "labels_sha256": label_hash,
            "roster_sha256": roster_hash, "coverage": coverage, "declared_slots": expected,
            "mean_reward": str(sum(rewards) / expected) if valid else None,
            "observed": observed, "labels": by_label, "cost": stats, "cases": cases}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exports", type=Path, nargs="+")
    parser.add_argument("--roster", type=Path, help="Local JSON array of task IDs in the original plan")
    parser.add_argument("--labels", type=Path, help="Local JSON object mapping case references to human labels")
    args = parser.parse_args()
    try:
        report = inspect(args.exports, labels=args.labels, roster=args.roster)
    except (ValueError, KeyError, TypeError, OSError, ArithmeticError, RecursionError, AttributeError):
        report = {"status": "HOLD", "issues": ["invalid_or_unreadable_input"]}
    print(json.dumps(report, allow_nan=False, sort_keys=True, indent=2))
    return 2 if report["status"] == "HOLD" else 0


if __name__ == "__main__":
    raise SystemExit(main())
