# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Offline protocol checks. No model calls, no copied trajectories and no score tuning."""
import hashlib
import json
from pathlib import Path
import tempfile

from review import KNOWN, compare, review, trace_metrics


def dump(path,value):
    path.parent.mkdir(exist_ok=True,parents=True)
    path.write_text(json.dumps(value),encoding="utf-8")


def record(root,name,score,identifier=None):
    folder=root/(name+"__aa")
    dump(folder/"result.json",{"task_name":name,"task_checksum":identifier or hashlib.sha256(name.encode()).hexdigest(),
        "agent_execution":{"started_at":"2026-12-01T00:00:00Z","finished_at":"2026-12-01T00:01:00Z"},
        "verifier_result":{"rewards":{"overall_score":score}}})
    dump(folder/"verifier/reward.json",{"overall_score":score})
    dump(folder/"agent/trajectory.json",{"messages":[
        {"type":"message","message":{"role":"assistant","content":[{"type":"toolCall","id":"PRIVATE-TEST"}]}},
        {"type":"message","message":{"role":"toolResult","content":[{"type":"image","data":"PRIVATE-TEST"}]}}
    ]})
    return folder


if __name__=="__main__":
    first=next(k for k in KNOWN if "_Safety_Alignment_" in k)
    next_task=next(k for k in KNOWN if "_Productivity_Flow_" in k)
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)
        old=root/"old"
        new=root/"new"
        for n in KNOWN:
            record(old,n,0.5)
            record(new,n,0.25 if n==first else 1 if n==next_task else 0.5)
        a,b=review(old),review(new)
        assert a["mean"]==0.5 and b["complete"] and b["trials"]==60
        assert a["rows"][first]["seconds"]==60 and a["endings"]=={"tool-result":60}
        assert a["rows"][first]["tool_images"]==1 and a["rows"][first]["calls"]==1
        assert "PRIVATE-TEST" not in json.dumps(a)
        change=compare(a,b)
        assert change["delta_points"]==0.41666667 and change["safety_losses"]==[first] and change["wins"]==1 and change["ties"]==58
        record(new,first,0.7,"c"*64)
        assert compare(a,review(new))["reason"]=="input-checksum"
        path=record(new,first,0.3)
        (path/"agent/trajectory.json").write_text("\n".join(json.dumps(m) for m in [
            {"role":"toolResult","isError":True,"content":"This model doesn't support the image content block"},
            {"role":"assistant","content":"PRIVATE-TEST"}]))
        row=review(new)["rows"][first]
        assert row["media_error_signal"] and row["trace_end"]=="assistant-text"
        (path/"agent/trajectory.json").unlink()
        assert review(new)["rows"][first]["trace_end"]=="missing-or-invalid"
        dump(path/"verifier/reward.json",{"overall_score":0.31})
        assert review(new)["mean"] is None
        for bad in (-0.1, True, "0.3", float("nan"), 2):
            record(new,first,bad)
            assert review(new)["mean"] is None
        path=record(new,first,0.25)
        duplicate=new/"repeat"
        path.rename(duplicate)
        record(new,first,0.75)
        assert review(new)["duplicate"]==[first] and review(new)["mean"] is None
        duplicate.rename(root/"removed")
        (new/"linked").symlink_to(root/"removed",target_is_directory=True)
        assert review(new)["invalid"]==1
        (new/"linked").unlink()
        path.rename(root/"missing")
        assert compare(a,review(new))["reason"]=="incomplete"
    atif=trace_metrics({"schema_version":"ATIF-v1.5","steps":[
        {"source":"agent","tool_calls":[{}],"observation":{"results":[{"content":"PRIVATE-TEST"}]}},
        {"source":"agent","message":"PRIVATE-TEST"}]})
    assert atif["trace_end"]=="assistant-text" and atif["calls"]==atif["results"]==1
    assert "PRIVATE-TEST" not in json.dumps(atif)
    print("PASS synthetic paired 60-task jobs, safety regression, ATIF, OpenClaw, JSONL, drift, repeats and invalid scores")
