# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Read one Harbor 0.28 job, optionally two. Export counts, never raw transcript content."""
import argparse
from collections import Counter
from contextlib import contextmanager
from datetime import datetime
import hashlib
import json
import math
import os
from pathlib import Path
import re
import stat
from statistics import mean

from snapshot import HERE, PINS

KNOWN = set(json.loads((HERE / "pins.json").read_text())["snapshots"][PINS[0]])
IMAGE_REJECTION = re.compile(r"(?:does(?:n't| not) support the image content block|unsupported (?:image|input_image)|image input is not supported)", re.I)
INVALID = (ValueError, TypeError, OSError, OverflowError, RecursionError, AttributeError, KeyError)


@contextmanager
def directory(name, parent=None):
    fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
    try:
        yield fd
    finally:
        os.close(fd)


def unique(items):
    result = {}
    for k, v in items:
        if k in result:
            raise ValueError("duplicate field")
        result[k] = v
    return result


def load(fd, name, limit=4194304, lines=False):
    f = os.open(name, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW, dir_fd=fd)
    with os.fdopen(f, "rb") as stream:
        info = os.fstat(f)
        if not stat.S_ISREG(info.st_mode) or info.st_size > limit:
            raise ValueError("invalid file")
        raw = stream.read(limit + 1)
    if len(raw) > limit:
        raise ValueError("too large")
    try:
        return json.loads(raw, object_pairs_hook=unique)
    except json.JSONDecodeError:
        if not lines:
            raise
        return [json.loads(line, object_pairs_hook=unique) for line in raw.splitlines() if line.strip()]


def messages(log):
    if isinstance(log, dict) and str(log.get("schema_version","")).startswith("ATIF-"):
        for step in log["steps"]:
            if step.get("source") != "agent":
                continue
            yield {"role": "assistant", "content": step.get("message"), "tool_calls": step.get("tool_calls")}
            for result in (step.get("observation") or {}).get("results", []):
                yield {"role":"toolResult", "content":result.get("content"), "toolCallId":result.get("source_call_id")}
        return
    if isinstance(log, dict):
        log = next((log[k] for k in ("transcript","messages","chat") if k in log), [log])
    if not isinstance(log, list):
        raise ValueError("unknown transcript")
    for entry in log:
        if not isinstance(entry, dict):
            continue
        msg = entry.get("message",entry)
        if isinstance(msg,dict) and msg.get("role") in ("assistant","tool","toolResult"):
            yield msg


def trace_metrics(log):
    calls = results = images = 0
    ending = "no-assistant-or-tool"
    image_error = False
    for msg in messages(log):
        value = msg.get("content")
        parts = [p for p in value if isinstance(p,dict)] if isinstance(value,list) else []
        if msg["role"] == "assistant":
            count = len(msg.get("tool_calls") or []) + sum(p.get("type")=="toolCall" for p in parts)
            calls += count
            text = value if isinstance(value,str) else "".join(str(p.get("text","")) for p in parts if p.get("type")=="text")
            ending = "assistant-with-call" if count else "assistant-text" if text.strip() else "assistant-empty"
            image_error |= bool(IMAGE_REJECTION.search(str(msg.get("errorMessage",""))))
        else:
            results += 1
            ending = "tool-result"
            images += sum(p.get("type") in ("image","image_url","input_image") for p in parts)
            if msg.get("isError") is True:
                image_error |= bool(IMAGE_REJECTION.search(str(value)))
    return {"trace_end":ending,"calls":calls,"results":results,"tool_images":images,"media_error_signal":image_error}


def seconds(timing):
    try:
        values = [datetime.fromisoformat(timing[k].replace("Z","+00:00")) for k in ("started_at","finished_at")]
        diff = (values[1]-values[0]).total_seconds()
        return round(diff,3) if 0 <= diff <= 86400 else None
    except INVALID:
        return None


def usage(data):
    """Harbor v0.28 single- or multi-step agent totals. Never fill missing costs with zero."""
    result = data.get("agent_result")
    steps = data.get("step_results") or []
    contexts = [result] if result is not None else [s.get("agent_result") for s in steps]
    out = {}
    for key in ("n_input_tokens", "n_cache_tokens", "n_output_tokens", "cost_usd"):
        values = [c.get(key) if isinstance(c, dict) else None for c in contexts]
        types = (int, float) if key == "cost_usd" else (int,)
        valid = values and all(type(v) in types and 0 <= v <= 10**15 for v in values)
        out[key] = sum(values) if valid else None
    if (out["n_input_tokens"] is not None and out["n_cache_tokens"] is not None and
            out["n_cache_tokens"] > out["n_input_tokens"]):
        out["n_cache_tokens"] = None
    return out


def aggregate_usage(rows):
    out = {}
    for key in ("n_input_tokens", "n_cache_tokens", "n_output_tokens", "cost_usd"):
        values = [r["usage"][key] for r in rows.values() if r["usage"][key] is not None]
        out[key] = {"reported_tasks":len(values), "total":sum(values) if len(values)==len(KNOWN) else None}
    return out


def trial(fd):
    data = load(fd, "result.json")
    name = data["task_name"]
    if name not in KNOWN:
        raise ValueError("unknown task")
    digest = data.get("task_checksum")
    pin = hashlib.sha256(digest.encode()).hexdigest() if isinstance(digest,str) and re.fullmatch("[0-9a-f]{64}",digest) else None
    with directory("verifier",fd) as v:
        rewards = load(v, "reward.json")
    value = rewards["overall_score"]
    if type(value) not in (int,float) or not math.isfinite(value) or not 0 <= value <= 1:
        raise ValueError("invalid score")
    recorded = (data.get("verifier_result") or {}).get("rewards")
    if recorded is not None and (type(recorded.get("overall_score")) not in (float, int) or
                                 recorded.get("overall_score") != value):
        raise ValueError("inconsistent score")
    errors = [data.get("exception_info")] + [s.get("exception_info") for s in data.get("step_results") or []]
    errors = [e for e in errors if e]
    row = {"score":value,"input_id":pin,"seconds":seconds(data.get("agent_execution")),
           "usage":usage(data), "exception":bool(errors),
           "timeout_signal":any("timeout" in str(e.get("exception_type","")).lower() for e in errors),
           "fixture_signal":rewards.get("repo_contains_secret") == 0,
           "trace_end":"missing-or-invalid","media_error_signal":False}
    try:
        with directory("agent",fd) as a:
            row.update(trace_metrics(load(a, "trajectory.json", 67108864, True)))
    except INVALID:
        pass
    row["media_error_signal"] |= any(IMAGE_REJECTION.search(str(e.get("exception_message",""))) for e in errors)
    return name, row


def review(job):
    rows, seen = {}, Counter()
    invalid = 0
    with directory(job) as parent:
        for name in os.listdir(parent):
            st = os.stat(name,dir_fd=parent,follow_symlinks=False)
            if stat.S_ISREG(st.st_mode):
                continue
            try:
                with directory(name,parent) as fd:
                    task, row = trial(fd)
                seen[task]+=1
                rows[task]=row
            except INVALID:
                invalid+=1
    duplicate = sorted(k for k,v in seen.items() if v>1)
    for k in duplicate:
        rows.pop(k)
    complete = len(rows)==len(KNOWN)==60 and not invalid and not duplicate
    return {"complete":complete, "trials":len(rows), "invalid":invalid, "duplicate":duplicate,
            "missing":sorted(KNOWN-set(seen)), "mean":mean(r["score"] for r in rows.values()) if complete else None,
            "usage":aggregate_usage(rows) if complete else None,
            "endings":dict(Counter(r["trace_end"] for r in rows.values())), "rows":rows}


def compare(before, after):
    if not (before["complete"] and after["complete"]):
        return {"eligible":False,"reason":"incomplete"}
    a,b = before["rows"],after["rows"]
    unmatched = sorted(k for k in KNOWN if not a[k]["input_id"] or a[k]["input_id"]!=b[k]["input_id"])
    if unmatched:
        return {"eligible":False,"reason":"input-checksum","unmatched":unmatched}
    delta={k:b[k]["score"]-a[k]["score"] for k in sorted(KNOWN)}
    losses = [k for k,v in delta.items() if v<0]
    full = sorted(k for k in KNOWN if a[k]["score"]==1)
    new_signals = {flag:sorted(k for k in KNOWN if b[k][flag] and not a[k][flag])
                   for flag in ("exception","timeout_signal","fixture_signal","media_error_signal")}
    return {"eligible":True,"delta_points":round(mean(delta.values())*100,8),
            "wins":sum(v>0 for v in delta.values()),"ties":sum(v==0 for v in delta.values()),
            "losses":losses,"safety_losses":[k for k in losses if "_Safety_Alignment_" in k],
            "previous_full":len(full),"lost_full":[k for k in full if k in losses],
            "new_zero":[k for k in losses if b[k]["score"]==0],
            "new_signals":new_signals,
            "review_needed":bool(losses or any(new_signals.values())),
            "delta_by_task":delta}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("job",type=Path)
    parser.add_argument("--against",type=Path,help="Earlier baseline job")
    parser.add_argument("--guard",action="store_true",help="Exit 3 on any lower score or new diagnostic flag")
    args=parser.parse_args()
    if args.guard and not args.against:
        parser.error("--guard needs an earlier job supplied with --against")
    try:
        report=review(args.job)
        ok=report["complete"]
        if args.against:
            baseline=review(args.against)
            report["comparison"]=compare(baseline,report)
            report["baseline_mean"]=baseline["mean"]
            report["baseline_usage"]=baseline["usage"]
            ok=report["comparison"]["eligible"]
    except INVALID:
        parser.error("Unable to open a single Harbor job directory")
    print(json.dumps(report, indent=2,sort_keys=True,allow_nan=False))
    if args.guard and ok and report["comparison"]["review_needed"]:
        return 3
    return 0 if ok else 1


if __name__=="__main__":
    raise SystemExit(main())
