// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import {readFile} from "node:fs/promises";
import {createServer} from "node:http";
import {once} from "node:events";
import {withPostgres,runInFixture,privateUrl} from "./postgres.mjs";
import {isolate} from "./local-only.mjs";

if (process.argv[2] !== "worker") {
  await withPostgres(async (db, url) => {
    await db.query(await readFile(new URL("../../../../lib/lukas-core/spend.sql",import.meta.url),"utf8"));
    await db.query("INSERT INTO lukas_spend_accounts(id,limit_microusd,expires_at,active) VALUES ('fixture',250000,now()+interval '1 hour',true)");
    await db.query("INSERT INTO lukas_spend_routes VALUES ('fixture','local','fixture',30,50000)");
    console.log(runInFixture(url,["--import","tsx",fileURLToPath(import.meta.url),"worker"]).trim().split("\n").at(-1));
  });
} else {
  const url=privateUrl(process.env.DATABASE_URL);
  isolate();
  const server=createServer();
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const pending=[];
  server.on("request",(req,res)=>{
    req.resume();
    pending.push(res);
    if(pending.length===2) for(const [idx,total] of [[1,180],[0,120]]) {
      const out=pending[idx];
      out.setHeader("x-request-id","req_"+idx);
      out.setHeader("Content-Type","application/json");
      out.end(JSON.stringify({id:"completion_"+idx,model:"fixture",choices:[{message:{content:"answer"},finish_reason:"stop"}],
        usage:{prompt_tokens:total-10,completion_tokens:10,prompt_tokens_details:{cached_tokens:15,cache_write_tokens:5},cost:idx?0.03:0.02}}));
    }
    if (pending.length===3) {
      res.writeHead(503,{"x-request-id":"req_failed"});
      res.end("fake outage");
    }
  });
  const base="http://127.0.0.1:"+server.address().port+"/v1";
  Object.assign(process.env,{DATABASE_URL:url.href,NODE_ENV:"production",LUKAS_SPEND_ACCOUNT:"fixture",
    LUKAS_LOCAL_BASE_URL:base,LUKAS_ROUTE_POLICY:JSON.stringify({"*":[["local:fixture",base]]})});
  const {pool}=await import("@workspace/db");
  const {callLukasModel}=await import("@workspace/lukas-core/model/model-client");
  const {verbrauchLeeren:flush}=await import("@workspace/lukas-core/usage/source");
  const {storedRequests,reconcileRequests}=await import("@workspace/lukas-core/usage/reconcile");
  const request=()=>callLukasModel({route:{model:"fixture",provider:"local",profile:"general",reason:"offline"},
    allowFallback:false,maxTokens:20,signal:AbortSignal.timeout(6000),
    messages:[{role:"user",content:"fixture private content"},
      {role:"tool",tool_call_id:"f",content:"x".repeat(4200)+" Invoice: GH-7781 "+"y".repeat(1500)},
      {role:"tool",tool_call_id:"g",content:"second"},{role:"tool",tool_call_id:"h",content:"third"}]});
  try {
    await Promise.all([request(),request()]);
    await assert.rejects(request());
    await flush();
    const {rows}=await pool.query('SELECT id,root_id AS "rootId",auftrag_id AS "auftragId",phase,provider,model,quelle,status,eingabe,ausgabe,cache_lesen AS "cacheLesen",cache_schreiben AS "cacheSchreiben",nachweis FROM lukas_verbrauch_aufrufe');
    assert.equal(rows.length,3);
    assert.deepEqual(rows.map(x=>x.nachweis.requestId).sort(),["req_0","req_1","req_failed"]);
    assert.equal(new Set(rows.map(r=>r.rootId)).size,3);
    assert.equal(new Set(rows.map(r=>r.nachweis.spendAttemptId)).size,3);
    assert.ok(rows.every(r=>r.nachweis.accountRef && r.nachweis.accountRef!=="fixture"));
    assert.ok(!JSON.stringify(rows).includes("fixture private content"));
    const contexts=await pool.query("SELECT kontext FROM lukas_verbrauch_aufrufe");
    for (const {kontext:c} of contexts.rows) {
      assert.equal(c.inputTextChars,5700+" Invoice: GH-7781 fixture private contentsecondthird".length);
      assert.ok(c.compactedTextChars<c.inputTextChars);
      assert.equal(c.windowTextChars,c.compactedTextChars);
      assert.ok(!JSON.stringify(c).includes("GH-7781"));
    }
    const ok=storedRequests(rows.filter(r=>r.status==="ok"));
    const summary=reconcileRequests([...ok,...ok]);
    assert.equal(summary.tokens,300);
    assert.equal(summary.reportedMicros,50000);
    assert.equal(summary.heldMicros,100000);
    assert.equal(summary.billedMicros,null);
    assert.equal(summary.unlinked,0);
    const all=reconcileRequests(storedRequests(rows));
    assert.equal(all.heldMicros,150000);
    assert.equal(all.tokens,null);
    assert.equal(all.savingsEligible,false);
    console.log("PASS two overlapping HTTP replies and one failed request, correlated to three database holds");
  } finally { server.closeAllConnections();server.close();await pool.end(); }
}
