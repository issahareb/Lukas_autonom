// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Optional wall-clock regression. A test server delays one response beyond
// the SDK's default minute. No command, external service or model is used.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";

if (process.argv[2] !== "worker") {
  assert.ok([undefined,"--elapsed","--extended"].includes(process.argv[2]));
  await withPostgres(async (_db, url) => console.log(runInFixture(url,
    ["--import","tsx",fileURLToPath(import.meta.url),"worker",process.argv[2] ?? "quick"],
    { timeout: process.argv[2]==="--extended"?385_000:125_000 }).split("\n").filter(x=>x.startsWith("PASS")).join("\n")));
} else {
  const url=privateUrl(process.env.DATABASE_URL);
  isolate();
  Object.assign(process.env, { DATABASE_URL:url.href, NODE_ENV:"production", LUKAS_BACKGROUND_PAUSED:"true",
    LUKAS_ISOLATED_WORKSPACE:"workspace" });
  const {pool} = await import("@workspace/db");
  const {setMcpRiskTiers}=await import("../../src/lib/policy.ts");
  const {executeLukasTool:dispatch}=await import("../../src/lib/lukas-tools.ts");
  const extended=process.argv[3]==="--extended";
  const delay=extended?305_000:process.argv[3]==="--elapsed"?63_000:25;
  const calls=[];
  const notices=[];
  const abort=new AbortController();
  const server=createServer(async (req,res)=>{
    if (req.method!=="POST") { res.writeHead(405);res.end();return; }
    const parts=[];
    for await(const part of req) parts.push(part);
    const message=JSON.parse(Buffer.concat(parts).toString());
    const reply=result=>{
      res.writeHead(200,{"content-type":"application/json"});
      res.end(JSON.stringify({jsonrpc:"2.0",id:message.id,result}));
    };
    if (message.method==="initialize")
      return reply({protocolVersion:message.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:"loopback",version:"1"}});
    if (message.method.startsWith("notifications/")) {
      notices.push(message.method);res.writeHead(202);res.end();return;
    }
    assert.equal(message.method,"tools/call");
    const {name,arguments:args}=message.params;
    calls.push(name);
    assert.equal(name,"exec");
    const delayed=setTimeout(()=>reply({content:[{type:"text",text:"[exit 0]\nfixture output"}]}),
      args.command==="cancel" ? 3500 : delay);
    res.on("close",()=>clearTimeout(delayed));
    if (args.command==="cancel") abort.abort(new Error("task deadline"));
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  try {
    await pool.query("INSERT INTO lukas_mcp_servers(slug,name,url,status,tools,risk_tier) VALUES('workspace','workspace',$1,'connected',$2,'R1')",
      ["http://127.0.0.1:"+server.address().port+"/mcp",JSON.stringify([{name:"exec",inputSchema:{type:"object"}}])]);
    setMcpRiskTiers([{slug:"workspace",riskTier:"R1"}]);
    const run=(command,signal)=>dispatch("mcp_call",{server:"workspace",tool:"exec",args:{command,timeout:extended?330:90}},{signal});
    const start=performance.now();
    const result=await run("test",undefined);
    assert.match(result,/fixture output/);
    const ms=Math.round(performance.now()-start);
    assert.ok(ms >= delay && ms < delay + 37_000);
    assert.deepEqual(calls,["exec"]);
    console.log("PASS isolated command receipt after",ms,"ms without replay");
    const cancelled=performance.now();
    await assert.rejects(run("cancel",abort.signal));
    assert.ok(performance.now()-cancelled<2800,"the outer deadline must win");
    assert.deepEqual(calls,["exec","exec"]);
    await assert.rejects(run("test",abort.signal));
    assert.deepEqual(calls,["exec","exec"],"a pre-cancelled task cannot start another command");
    console.log("PASS a cancelled host scope prevents late success and repeated dispatch");
  } finally {
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await pool.end();
  }
}
