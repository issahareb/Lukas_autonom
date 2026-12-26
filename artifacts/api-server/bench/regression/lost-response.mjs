// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// A deliberately non-idempotent loopback endpoint records every POST before
// losing the acknowledgement. This exercises the ledger, not real providers.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { privateUrl, runInFixture, withPostgres } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";

const cases = [
  ["email_send", {to:"team@example.invalid",subject:"test",body:"fixture"}],
  ["ruf_an", {contact:"fixture"}],
  ["telefon_hinweis", {message:"fixture"}],
  ["browser_do", {sitzung:"fixture",schritte:[]}],
  ["execute_on_host", {command:"fixture"}],
  ["mcp_call", {server:"fixture",tool:"reserve_slot",args:{slot:1}}],
  ["mcp__fixture__reserve_slot", {slot:2}],
];
const phase=process.argv[2];
if(!phase) {
  await withPostgres(async (db,url)=>{
    await db.query("CREATE TABLE fixture_effects(id text PRIMARY KEY, attempts integer NOT NULL)");
    for(const mode of ["send","restart"]) {
      runInFixture(url,["--import","tsx",fileURLToPath(import.meta.url),mode]);
      const total=cases.length*2+1;
      assert.deepEqual((await db.query("SELECT count(*)::int AS n,max(attempts) AS m FROM fixture_effects")).rows,[{n:total,m:1}]);
      assert.deepEqual((await db.query("SELECT status,count(*)::int AS n FROM lukas_aktionen GROUP BY status")).rows,
        [{status:"unklar",n:total}]);
    }
    console.log("PASS",cases.length*2+1,"lost replies, no duplicates during concurrent retries or after worker restart");
  });
} else {
  assert(["send","restart"].includes(phase));
  const url=privateUrl(process.env.DATABASE_URL);
  isolate();
  process.env.DATABASE_URL=url.href;
  process.env.NODE_ENV="production";
  const {pool}=await import("@workspace/db");
  const {withActionLedger,needsActionLedger}=await import("../../src/lib/action-ledger.ts");
  const server=createServer(async (req,res)=>{
    const id=req.url.slice(1);
    await pool.query("INSERT INTO fixture_effects VALUES($1,1) ON CONFLICT(id) DO UPDATE SET attempts=fixture_effects.attempts+1",[id]);
    if(id==="operate" || id.startsWith("close")) return res.destroy();
    res.writeHead(200,{"content-type":"application/json"});
    res.write('{"status":');
    // Keep the response incomplete until the client abandons it.
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  try {
    const {browserServiceCall}=await import("../../src/lib/browser-service.ts");
    process.env.LUKAS_BROWSER_URL="http://127.0.0.1:"+server.address().port;
    process.env.LUKAS_BROWSER_TOKEN="synthetic".repeat(5);
    const plan={sitzung:"rpc",schritte:[{art:"klicke",wahl:"submit"}]};
    const operate=()=>withActionLedger("browser_do",plan,1,()=>browserServiceCall("operate",plan));
    if(phase==="send") await assert.rejects(operate(),{name:"UnconfirmedAction"});
    await operate();
    for(const [tool,args] of cases) for(const fault of ["close","stall"]) {
      assert(needsActionLedger(tool));
      const input={...args,fault,...(tool==="email_send"?{subject:fault}:{})};
      const submit=()=>withActionLedger(tool,input,1,async ()=>{
        const controller=new AbortController();
        const response=await fetch("http://127.0.0.1:"+server.address().port+"/"+fault+tool,
          {method:"POST",signal:controller.signal});
        const timer=setTimeout(()=>controller.abort(),30);
        try { return await response.text(); } finally { clearTimeout(timer); }
      });
      if(phase==="send") await assert.rejects(submit(),/fetch failed|abort|socket/i);
      await Promise.all([submit(),submit()]);
    }
  } finally {
    server.closeAllConnections();
    server.close();
    await pool.end();
  }
}
