# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Exercise the billing path without real credentials or paid requests."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here.parent / "paw"))
from database import ROOT, database

with tempfile.TemporaryDirectory() as home, database() as url:
    stub = Path(home) / "stub.mjs"
    stub.write_text("""
import assert from "node:assert/strict";
globalThis.fetch = async (url, init) => {
  assert.equal(url, "https://api.grok.com/v1/responses");
  assert.equal(init.redirect, "error");
  assert.equal(init.headers.Authorization, "Bearer fixture-only");
  const b = JSON.parse(init.body);
  assert.equal(b.store, false);
  assert.equal(b.tools.length, 1);
  assert.equal(b.model, "grok-4.7");
  const reply = b.input.some(x => x.type === "function_call_output");
  const output = reply
    ? [{type:"message",content:[{type:"output_text",text:'{"answer":0}'}]}]
    : [{type:"function_call",name:"read_records",arguments:"{}",call_id:"q"}];
  const usage = {input_tokens:50,output_tokens:5,total_tokens:85};
  if (!process.env.MISSING) usage.cost_in_usd_ticks = 10000000;
  return Response.json({status:"completed",model:b.model,output,usage});
};
""")
    for mode, budget in (("normal",25000000),("one",24000000),("missing",25000000),("short",23999999)):
        report = Path(home) / mode
        env = dict(PATH=os.environ["PATH"], HOME=home, TZ="UTC", NODE_ENV="production",
                   XAI_API_KEY="fixture-only", DATABASE_URL=url, GROK_BUDGET_MICROUSD=str(budget))
        if mode == "missing":
            env["MISSING"] = "1"
        cmd = ["node","--import","tsx","--import",str(stub),str(here / "pilot.mjs"),str(report),"--allow-paid"]
        result = subprocess.run(cmd,env=env,cwd=ROOT,capture_output=True,timeout=60)
        if mode == "short":
            assert result.returncode and not report.exists()
            continue
        events = [json.loads(line) for line in report.read_text().splitlines()]
        assert "fixture-only" not in report.read_text()
        assert all(e.get("spent",0) <= budget for e in events)
        if mode == "missing":
            assert result.returncode and sum(e["event"] == "reserve" for e in events) == 1
            continue
        assert result.returncode == 0, result.stderr.decode()[-800:]
        assert b"Zug wurde beendet, bevor Lukas fertig war" not in result.stdout + result.stderr, (
            "A complete answer on round two was marked interrupted"
        )
        summary = events[-1]
        pairs = 12 if mode == "normal" else 1
        assert summary["pairs"] == pairs and summary["complete"] == (pairs == 12)
        for arm in ["direct","lukas"]:
            assert summary[arm]["chargedMicroUsd"] == pairs * 2000
            assert summary[arm]["solved"] == 0 and summary[arm]["microUsdPerSolution"] is None
        print("PASS", mode, pairs, "mocked pairs")
    print("PASS budget refusal, no partial pairs, missing receipt stops, failed tasks included")
