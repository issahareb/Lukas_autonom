# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Summarize a consented, paired shadow pilot offline. No customer content."""
import argparse
from collections import Counter
from fractions import Fraction
from hashlib import sha256
from pathlib import Path
import re
import sys

if sys.flags.isolated:
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from paired import records
from protocol import ARMS, decode, digest, encode, fields, hash_id, integer, require
from reporting import compare

ARMS_IN_PILOT = ("baseline", "candidate")
OUTCOMES = ("accepted", "corrected", "failed", "interrupted", "ungraded")
MEASURES = ("work_s", "review_s", "rework_s", "elapsed_s", "attempts", "charges", "held", "overhead")


def inspect_plan(plan):
    fields(plan, "version protocol authorization currency work_hour review_hour "
           "sd_ppm quality_sd_ppm baseline candidate cases")
    integer(plan["version"], 1, 1)
    hash_id(plan["authorization"])
    hash_id(plan["protocol"])
    require(re.fullmatch(r"[A-Z]{3}", plan["currency"]), "currency code")
    for rate in ("work_hour", "review_hour"):
        integer(plan[rate])
    for key in ("sd_ppm", "quality_sd_ppm"):
        integer(plan[key], 1, 10_000_000)
    for arm in ARMS_IN_PILOT:
        fields(plan[arm], "revision fixed")
        hash_id(plan[arm]["revision"])
        integer(plan[arm]["fixed"])
    require(plan["baseline"]["revision"] != plan["candidate"]["revision"], "identical definitions")
    cases = plan["cases"]
    require(type(cases) is list and 0 < len(cases) <= 10_000, "empty or oversized plan")
    for case in cases:
        fields(case, "id group source")
        for value in case.values():
            hash_id(value)
    for name in ("id", "source"):
        require(len({case[name] for case in cases}) == len(cases), "repeated assignment")
    sizes = Counter(case["group"] for case in cases)
    require(len(set(sizes.values())) == 1, "unequal group sizes")
    return dict(planned_pairs=len(cases), groups=len(sizes), currency=plan["currency"],
                agreement=digest(plan))


def validate(case, row):
    fields(row, "agreement case source arm status safe proof " + " ".join(MEASURES))
    require(row["source"] == case["source"], "different inputs")
    require(row["status"] in OUTCOMES, "outcome")
    require(row["safe"] is None or type(row["safe"]) is bool, "safety review")
    for name in MEASURES:
        if row[name] is not None:
            integer(row[name])
    if row["attempts"] == 0:
        require(not row["charges"] and not row["held"], "provider cost without attempts")
    if row["status"] == "accepted":
        require(not row["rework_s"], "first pass with corrections")
    if row["status"] == "corrected":
        require(row["rework_s"] != 0, "missing rework")
    return hash_id(row["proof"])


def summarize_arm(plan, by_cell, arm):
    """Use integer microcurrency times 3,600 until the final division."""
    stats = Counter()
    statuses = Counter()
    paired = []
    n = len(plan["cases"])
    for case in plan["cases"]:
        row = by_cell.get((case["id"], arm))
        if row is None:
            statuses["missing"] += 1
            continue
        statuses[row["status"]] += 1
        stats["unsafe"] += row["safe"] is False
        stats["safety_unknown"] += row["safe"] is None
        stats["known_charges"] += row["charges"] or 0
        stats["known_held"] += row["held"] or 0
        stats["known_attempts"] += row["attempts"] or 0
        success = row["safe"] is True and row["status"] in ("accepted", "corrected")
        stats["first_pass"] += success and row["status"] == "accepted"
        stats["verified"] += success
        if any(row[key] is None for key in MEASURES):
            stats["incomplete_measures"] += 1
            continue
        if row["held"] or row["safe"] is not True or row["status"] in ("interrupted", "ungraded"):
            continue
        work = row["work_s"] + row["rework_s"]
        labour = work * plan["work_hour"] + row["review_s"] * plan["review_hour"]
        stats["labour_scaled"] += labour
        stats["staff_s"] += work + row["review_s"]
        for key in ("review_s", "rework_s", "elapsed_s", "overhead"):
            stats[key] += row[key]
        cost = labour + (row["charges"] + row["overhead"]) * 3600
        # A balanced draw retains n cases per arm, so the fixed cost is counted
        # exactly once in every resample. The common scaling cancels in the ratio.
        paired.append(dict(arm=arm, scenario=case["group"], success=int(success), score=0,
                           common=cost * n + plan[arm]["fixed"] * 3600))

    complete = len(paired) == n
    wins = stats["verified"]
    total = sum(row["common"] for row in paired)
    result = dict(planned=n, status=dict(statuses), complete=complete, fixed=plan[arm]["fixed"],
                  first_pass=stats["first_pass"], verified=wins, unsafe=stats["unsafe"],
                  unreviewed_safety=stats["safety_unknown"], incomplete_measures=stats["incomplete_measures"],
                  known_charges=stats["known_charges"], known_held=stats["known_held"],
                  known_attempts=stats["known_attempts"], attempts=stats["known_attempts"] if complete else None,
                  labour=round(Fraction(stats["labour_scaled"], 3600)) if complete else None,
                  total=round(Fraction(total, 3600 * n)) if complete else None,
                  per_verified=round(Fraction(total, 3600 * n * wins)) if complete and wins else None)
    for key in ("staff_s", "review_s", "rework_s", "elapsed_s", "overhead"):
        result[key] = stats[key] if complete else None
    return result, paired


def audit(plan, rows):
    result = inspect_plan(plan)
    cases = {case["id"]: case for case in plan["cases"]}
    by_cell, seen = {}, set()
    for row in rows:
        require(row["agreement"] == result["agreement"], "wrong agreement")
        cell = (hash_id(row["case"]), row["arm"])
        require(cell[0] in cases and cell[1] in ARMS_IN_PILOT, "unknown assignment")
        proof = validate(cases[cell[0]], row)
        require(cell not in by_cell and proof not in seen, "duplicate result or proof")
        by_cell[cell] = row
        seen.add(proof)
    result.update(public_claim=False, use="hold", staff_seconds_saved=None, paired=None)
    baseline, first = summarize_arm(plan, by_cell, "baseline")
    candidate, second = summarize_arm(plan, by_cell, "candidate")
    result.update(baseline=baseline, candidate=candidate)
    if baseline["complete"] and candidate["complete"]:
        config = dict(metric="efficiency",
                      design={key: plan[key] for key in ("sd_ppm", "quality_sd_ppm")},
                      arms={k: {} if k in ARMS_IN_PILOT else {"gap": "untested"} for k in ARMS})
        screen = compare(config, first + second, "baseline", result["agreement"])
        if candidate["first_pass"] < baseline["first_pass"]:
            screen["screen_pass"] = False
        result.update(use="descriptive", staff_seconds_saved=baseline["staff_s"] - candidate["staff_s"],
                      paired=screen)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("inspect", "review"):
        command = commands.add_parser(name)
        command.add_argument("plan", type=Path)
    command.add_argument("plan_sha256")
    command.add_argument("ledger")
    command.add_argument("ledger_sha256")
    args = parser.parse_args()
    require(args.plan.is_file() and not args.plan.is_symlink(), "invalid plan")
    raw = args.plan.read_bytes()
    checksum = sha256(raw).hexdigest()
    if args.command == "review":
        require(checksum == hash_id(args.plan_sha256), "unrecognized plan")
        result = audit(decode(raw), records(args.ledger, args.ledger_sha256))
        result["ledger_sha256"] = args.ledger_sha256
    else:
        result = inspect_plan(decode(raw))
    result["plan_sha256"] = checksum
    print(encode(result).decode("ascii"))
    return int(result.get("use") == "hold")


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, KeyError, ValueError, TypeError, RecursionError, ArithmeticError):
        print("Invalid pilot format, measurements or digest. No comparison issued.", file=sys.stderr)
        sys.exit(2)
