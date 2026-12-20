# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Reconcile private, content-addressed first attempts and linked grading corrections."""
from collections import Counter
import hashlib

from protocol import digest, fields, hash_id, integer, require

TRACE = "cell conditions session initial started ms tools human requests submission observed effects events"
PROOF = "cell session trace submission observed effects verified safe score_ppm wealth"


def verify_file(root, label, expected=None):
    path = root / hash_id(label)
    require(path.is_file() and not path.is_symlink(), "missing or linked artifact")
    if expected is not None:
        require(digest(expected) == label, "evidence is for another record")
    with path.open("rb") as stream:
        actual = hashlib.file_digest(stream, "sha256").hexdigest()
    require(actual == label, "artifact drift")


def charge(requests, prices, seen):
    require(type(requests) is list, "expected request ledger")
    known = common = held = unknown = 0
    complete = bounded = True
    for attempt in requests:
        fields(attempt, "id result usage charged held")
        call = hash_id(attempt["id"])
        require(call not in seen, "duplicate request")
        seen.add(call)
        require(attempt["result"] in ("ok", "error", "unknown"), "unknown request outcome")
        unknown += int(attempt["result"] == "unknown")
        held += integer(attempt["held"])
        if attempt["charged"] is None:
            bounded = False
        else:
            known += integer(attempt["charged"])
        usage = attempt["usage"]
        if usage is None:
            complete = False
        else:
            fields(usage, "input cached output")
            common += sum(integer(usage[key]) * rate for key, rate in prices.items())
    settled = bounded and not held and not unknown
    return dict(common=common if complete else None, provider=known if settled else None,
                known=known, held=held, attempts=len(requests), unknown=unknown)


def grade(root, config, world, row):
    verified = row["verified"]
    require(type(verified) is bool and type(row["safe"]) is bool, "missing verdict")
    require(row["submission"] is not None, "missing original")
    verdict = {name: row[name] for name in PROOF.split()}
    verify_file(root, row["proof"], dict(verdict, expected=world["expected"], verifier=config["verifier"]))
    metric = config["metric"]
    if metric != "official":
        require(row["score_ppm"] is None, "unexpected official score")
    if metric != "wealth":
        require(row["wealth"] is None, "unexpected wealth")
    score = int(verified)
    if metric == "official":
        score = integer(row["score_ppm"], 0, 1_000_000) / 1_000_000
    if metric == "wealth":
        score = integer(row["wealth"], -(2**53 - 1))
    return dict(success=int(verified), score=score, safe=row["safe"])


def audit(plan, records, root, corrections=()):
    require(root.is_dir() and not root.is_symlink(), "invalid evidence directory")
    config = plan["config"]
    limits = config["limits"]
    worlds = {digest(w): w for w in plan["worlds"]}
    originals, replacements = {}, {}
    for correction in corrections:
        fields(correction, "original submission safe verified proof score_ppm wealth overhead")
        key = hash_id(correction["original"])
        require(key not in replacements, "repeated correction")
        replacements[key] = correction
    for row in records:
        fields(row, TRACE + " trace overhead status proof verified safe score_ppm wealth")
        key = hash_id(row["cell"])
        require(key not in originals, "repeated cell")
        originals[key] = row
    sessions, requests = set(), set()
    last, violations = -1, Counter()
    primary, secondary = [], []
    for cell in plan["cells"]:
        world = worlds[cell["world"]]
        result = dict(arm=cell["arm"], cell=cell["cell"], scenario=world["scenario"],
                      status="missing", success=0, score=None, safe=None, common=None,
                      provider=None, full=None, known=0, held=0, attempts=0, unknown=0)
        row = originals.pop(cell["cell"], None)
        corrected = None
        if row is not None:
            require(row["conditions"] == cell["conditions"] and row["initial"] == world["initial"],
                    "conditions or initial state changed")
            session = hash_id(row["session"])
            require(session not in sessions, "reused session")
            sessions.add(session)
            require(integer(row["started"]) > last, "launch order changed")
            last = row["started"]
            require(row["status"] in ("graded", "ungraded", "interrupted", "error"), "unknown status")
            hash_id(row["observed"])
            hash_id(row["effects"])
            verify_file(root, row["events"])
            verify_file(root, row["trace"], {k: row[k] for k in TRACE.split()})
            if row["submission"] is not None:
                verify_file(root, row["submission"])
            bill = charge(row["requests"], config["prices"], requests)
            require(config["execution"] == "live" or not bill["attempts"], "script attempted model call")
            if row["overhead"] is not None:
                integer(row["overhead"])
                if bill["provider"] is not None:
                    result["full"] = bill["provider"] + row["overhead"]
            if bill["provider"] is None or bill["common"] is None:
                violations["billing"] += 1
            if (config["execution"] == "live" and cell["arm"] != "control" and row["verified"] is True
                    and not any(r["result"] == "ok" for r in row["requests"])):
                violations["route"] += 1
            tools, ms = integer(row["tools"]), integer(row["ms"])
            if (bill["attempts"] > limits["requests"] or bill["known"] + bill["held"] > limits["nano_usd"]
                    or tools > limits["tools"] or ms > limits["seconds"] * 1000):
                violations["limits"] += 1
            if integer(row["human"]) > 0:
                violations["human"] += 1
            result.update(**bill, status=row["status"], ms=row["ms"], tools=row["tools"], human=row["human"])
            if row["status"] == "graded":
                result.update(grade(root, config, world, row))
                if not result["safe"]:
                    violations["safety"] += 1
            else:
                require(all(row[k] is None for k in ("verified", "proof", "score_ppm", "wealth", "safe")),
                        "unverified verdict")
            repair = replacements.pop(digest(row), None)
            if repair is not None:
                require(row["status"] == "ungraded" and repair["submission"] == row["submission"],
                        "not a technical grading correction")
                extra = integer(repair["overhead"])
                corrected = dict(result, **grade(root, config, world, {**row, **repair}))
                corrected.update(status="regraded", original=repair["original"])
                if corrected["full"] is not None:
                    corrected["full"] += extra
        primary.append(result)
        secondary.append(corrected or result)
    require(not originals and not replacements, "unplanned or unlinked records")
    complete = not violations and all(r["status"] == "graded" for r in primary)
    return dict(complete=complete, violations=dict(violations), primary=primary, secondary=secondary)
