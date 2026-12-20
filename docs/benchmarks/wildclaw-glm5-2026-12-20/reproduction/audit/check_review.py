# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Offline protocol checks. No model calls, no copied trajectories and no score tuning."""
import hashlib
import json
from pathlib import Path
import tempfile
import subprocess
import sys

from review import KNOWN, compare, review, trace_metrics, usage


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
    single={"n_input_tokens":100,"n_cache_tokens":80,"n_output_tokens":5,"cost_usd":0.3}
    double={"agent_result":single,"step_results":[{"agent_result":single}]}
    assert usage(double)==single
    assert usage({"step_results":[{"agent_result":single}]*2})=={k:2*v for k,v in single.items()}
    assert usage({"step_results":[{"agent_result":single},{}]})["cost_usd"] is None
    assert usage({"agent_result":dict(single,n_cache_tokens=101)})["n_cache_tokens"] is None
    for bad in (False,"0",float("nan"),float("inf"),-0.2):
        assert usage({"agent_result":dict(single,cost_usd=bad)})["cost_usd"] is None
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
        assert change["review_needed"] and not change["lost_full"] and not change["new_zero"]
        assert a["usage"]["cost_usd"]=={"reported_tasks":0,"total":None}
        def guard(expected):
            result=subprocess.run([sys.executable,"-B",str(Path(__file__).with_name("review.py")),
                str(new),"--against",str(old),"--guard"],capture_output=True,text=True,check=False)
            assert result.returncode==expected and "PRIVATE-TEST" not in result.stdout
            return json.loads(result.stdout)
        assert guard(3)["comparison"]["safety_losses"]==[first]
        record(new,first,0.5)
        assert not guard(0)["comparison"]["review_needed"]
        record(old,first,1.0)
        path=record(new,first,0)
        changes=guard(3)["comparison"]
        assert changes["new_zero"]==changes["lost_full"]==[first]
        record(old,first,0.5)
        for n in KNOWN:
            file=record(new,n,0.5)/"result.json"
            data=json.loads(file.read_text())
            data["step_results"]=[{"agent_result":dict(single,cost_usd=0.5)}]
            if n==first:
                data["step_results"][0]["exception_info"]={"exception_type":"TrialTimeoutError","exception_message":"PRIVATE-TEST"}
            dump(file,data)
        flag=guard(3)
        assert flag["comparison"]["ties"]==60 and flag["comparison"]["new_signals"]["timeout_signal"]==[first]
        assert flag["usage"]["cost_usd"]=={"reported_tasks":60,"total":30}
        assert flag["usage"]["n_input_tokens"]["total"]==6000
        record(new,first,0.7,"c"*64)
        assert compare(a,review(new))["reason"]=="input-checksum"
        assert guard(1)["comparison"]["reason"]=="input-checksum"
        path=record(new,first,0.3)
        (path/"agent/trajectory.json").write_text("\n".join(json.dumps(m) for m in [
            {"role":"toolResult","isError":True,"content":"This model doesn't support the image content block"},
            {"role":"assistant","content":"PRIVATE-TEST"}]))
        row=review(new)["rows"][first]
        assert row["media_error_signal"] and row["trace_end"]=="assistant-text"
        (path/"agent/trajectory.json").unlink()
        assert review(new)["rows"][first]["trace_end"]=="missing-or-invalid"
        assert review(new)["usage"]["cost_usd"]=={"reported_tasks":59,"total":None}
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
    print("PASS synthetic paired 60-task jobs, regression guard, usage coverage, safety, ATIF, OpenClaw, JSONL, drift, repeats and invalid scores")
