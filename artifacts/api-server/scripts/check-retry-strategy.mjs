// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";

const dir = mkdtempSync(join(process.cwd(), ".local-tests-"));
let m;
try {
  const outfile = join(dir, "retry.mjs");
  const exports = ["./src/lib/tool-batch", "./src/lib/agent-loop", "./src/lib/read-outcome",
    "./src/lib/read-cache", "./src/lib/ai/result-store", "./src/lib/web-reader", "./src/lib/tool-selection"];
  await build({
    stdin:{ contents: exports.map(x => 'export * from "' + x + '";').join("\n"), loader:"ts", resolveDir:process.cwd() },
    outfile, platform:"node", format:"esm", bundle:true,
    plugins:[{name:"offline",setup(b){
      b.onResolve({filter:/^\.\/(browser|logger|network-guard)$/}, () => ({path:"fixture",namespace:"local"}));
      b.onLoad({filter:/.*/,namespace:"local"}, () => ({contents:
        'export const logger={};export function renderPage(){throw Error("unexpected")}export function validateDestination(){}'+
        'export async function safeFetch(){return globalThis.__pageFixture?.() ?? new Response("",{status:429,headers:{"retry-after":"19"}})}'}));
    }}],
  });
  m = await import(outfile);
} finally { rmSync(dir,{recursive:true,force:true}); }

const read = (args, name = "fetch_url") => ({ name, arguments: typeof args === "string" ? args : JSON.stringify(args) });
const a = read({url:"https://read.example", filters:{a:42,b:[1,2]}});
const same = read(' { "filters":{"b":[1,2], "a":42},"url":"https://read.example"} ');
const other = read({url:"https://read.example", filters:{a:42,b:[2,1]}});
const tools = [{type:"function",function:{name:"fetch_url"}}];
const limit = (retryAfter) => Object.assign(new Error("HTTP 429"),{retryAfter});
test("canonical duplicates count once per round, malformed and different inputs stay distinct", () => {
  const guard = new m.FailedAttempts();
  assert.deepEqual(guard.record([a,same],[true,true]),[]);
  assert.equal(guard.blocked(same),false);
  assert.equal(guard.record([same],[true]).length,1);
  assert.equal(guard.blocked(a),true);
  assert.equal(guard.blocked(other),false);
  assert.equal(guard.blocked(read({url:"https://read.example ",filters:{a:42,b:[1,2]}})),false);
  assert.equal(guard.blocked({...a,name:"web_search"}),false);
  assert.ok(m.validateToolCall(same,tools,guard).error.includes("Fehlrunden"));
  assert.ok(m.validateToolCall(a,[],guard).error.includes("nicht freigegeben"));
  guard.record([a,same],[true,false]);
  assert.equal(guard.blocked(same),false);
  const bad = read('{"q":"ignored","q":"ok"}');
  for(const _ of [1,2]) guard.record([bad],[true]);
  assert.equal(guard.blocked(read({q:"ok"})),false);
  assert.equal(guard.blocked(bad),true);
  assert.ok(m.validateToolCall(bad,tools).error);
  assert.doesNotThrow(()=>guard.blocked(read('{"deep":'+"[".repeat(5000)+"0"+"]".repeat(5000)+"}")));
});
test("a real read handler surfaces Retry-After from a mock response, only that read pauses", async () => {
  const guard = new m.FailedAttempts();
  const original = Date.now;
  let now = Date.parse("Mon, 05 Jan 2026 08:00:00 GMT");
  Date.now = () => now;
  try {
    let error;
    try { await m.fetchUrl("https://read.example"); } catch (e) { error=e; }
    assert.equal(error?.retryAfter,"19");
    guard.observeError(a,error);
    assert.ok(guard.record([a],[true],["Fehler: HTTP 429"])[0].content.includes("429"));
    const denial = m.validateToolCall(same,tools,guard).error;
    assert.ok(m.skippedForCooldown(denial));
    assert.deepEqual(guard.record([same],[true],[denial]),[]);
    assert.deepEqual(guard.record([same],[true],[denial]),[]);
    assert.equal(guard.blocked(other),false);
    assert.equal(new m.FailedAttempts().blocked(a),false);
    now+=18999;
    assert.equal(guard.blocked(a),true);
    now++;
    assert.equal(guard.blocked(a),false);
    assert.equal(m.retryAfterMs(limit("Mon, 05 Jan 2026 08:00:21 GMT"),now),2000);
    assert.equal(m.retryAfterMs(limit("0"),now),0);
    for(const text of ["-1","bad","",null]) assert.equal(m.retryAfterMs(limit(text),now),30_000);
    assert.equal(m.retryAfterMs(new Error("article mentions HTTP 429"),now),undefined);
    assert.equal(m.retryAfterMs("HTTP 429",now),undefined);
    const write = read({recipient:"example"},"email_send");
    guard.observeError(write,error);
    assert.equal(guard.blocked(write),false);
    assert.equal(m.gesperrteWerkzeugNamen("fetch_url",new Error("HTTP 403")).has("fetch_url"),true);
  } finally { Date.now=original; }
});
test("document navigation keeps offsets, UTF-16 boundaries and original corrections", async () => {
  const url = "https://read.example/";
  try {
    const source = "topic " + "x".repeat(14993) + "📄" + " revised " + "z".repeat(350);
    globalThis.__pageFixture = () => new Response(source);
    const first = await m.fetchUrl(url,0,"topic");
    const next = Number(first.match(/offset=(\d+)/)?.[1]);
    assert.equal(next,14999);
    assert.ok(!first.includes("\ud83d"));
    const second = await m.fetchUrl(url,next,"topic");
    assert.ok(second.includes("📄 revised "));
    assert.ok(!second.includes("topic "));
    assert.ok(!second.includes("offset="));
    globalThis.__pageFixture = () => new Response(
      '<p>Correction: date changed</p><a href="/detail">Details</a>' +
      '<script type="application/json">' + JSON.stringify({body:"y".repeat(16000)}) + '</script>',
      {headers:{"content-type":"text/html"}});
    const html = await m.fetchUrl(url);
    assert.ok(html.includes("Correction: date changed"));
    assert.ok(html.includes("https://read.example/detail"));
    const rest = await m.fetchUrl(url,15000);
    assert.ok(!rest.includes("https://read.example/detail"));
    assert.ok(rest.includes("yyy"));
  } finally { delete globalThis.__pageFixture; }
});
test("distinguish real access errors from status-like numbers in user data", () => {
  for (const msg of ["expected 401 entries", "Unable to process item 403", "/issues/403 invalid"]) {
    assert.equal(m.zugangsFehler("mcp_call",new Error(msg)),false);
  }
  for(const msg of ["HTTP/1.1 403", "401 Unauthorized", "status code 403", "HTTP 403"]){
    assert.equal(m.zugangsFehler("mcp_call",new Error(msg)),true);
  }
  assert.equal(m.zugangsFehler("github_request",Object.assign(new Error("not allowed"),{status:403})),true);
  assert.equal(m.zugangsFehler("github_request",Object.assign(new Error("HTTP 403 in response body"),{status:429})),false);
});
test("failed, empty and blocked responses are never reused as evidence", async () => {
  await m.mitErgebnisAblage(async () => {
    for(const bad of ["","  ","HTTP 429 Too Many Requests","HTTP/1.1 503","Fehler: timeout","[error 5] read",
      '{"status":"blocked"}','{"ok":false}','{"success":false}','{"status":"uncertain"}']) {
      m.leseCacheMerke(a.name,{q:1},bad);
      assert.equal(m.leseCacheHole(a.name,{q:1}),undefined);
    }
    const article = "A guide to HTTP 429. Example: [error 1]";
    m.leseCacheMerke(a.name,{q:1},article);
    assert.equal(m.leseCacheHole(a.name,{q:1}),article);
    assert.equal(m.istCachebar("mcp_call"),false);
    m.leseCacheLeeren();
    assert.equal(m.leseCacheHole(a.name,{q:1}),undefined);
  });
});
test("two unsuccessful strategies produce one safe hint without blocking shell commands", () => {
  const guard = new m.FailedAttempts();
  const shell = n => read({tool:"exec",args:{command:"cmd "+n}},"mcp_call");
  const output = "[exit 1]\nSECRET-DO-NOT-REPEAT";
  assert.deepEqual(guard.record([shell(1)],[false],[output]),[]);
  const [hint] = guard.record([shell(2)],[false],["[error] SECRET-DO-NOT-REPEAT"]);
  assert.ok(hint.content.includes("Teilergebnisse") && !hint.content.includes("SECRET"));
  assert.deepEqual(guard.record([shell(2)],[false],[output]),[]);
  assert.equal(guard.blocked(shell(2)),false);
  guard.record([shell(2),shell(3)],[false,false],[output,"[exit 0]\nlook: [exit 1]"]);
  assert.deepEqual(guard.record([shell(1)],[false],[output]),[]);
  assert.equal(guard.record([shell(2)],[false],[output]).length,1);
  const file = read({tool:"read_file",args:{path:"output"}},"mcp_call");
  for(let i=0;i<4;i++) assert.deepEqual(guard.record([file],[false],[output]),[]);
  guard.record([a],[true]);
  assert.equal(guard.record([other],[true]).length,1);
  assert.equal(guard.blocked(other),false);
});
test("long tasks receive two checkpoints, identical batches cannot inflate them or inject instructions", () => {
  assert.equal(m.AgentLoop,m.Arbeitsschleife);
  const original = Date.now;
  const seconds = process.env.LUKAS_TASK_SECONDS;
  let now=0;
  try {
    Date.now=()=>now;
    process.env.LUKAS_TASK_SECONDS="600";
    const loop = new m.AgentLoop();
    assert.deepEqual(loop.hinweise([a,a,same]),[]);
    assert.deepEqual(loop.hinweise([same]),[]);
    assert.equal(loop.hinweise([a,same]).length,1);
    assert.equal(loop.hinweise([a,same]).length,0);
    const raw = {...a,name:"UNTRUSTED text"};
    for(let i=0;i<3;i++) assert.ok(!JSON.stringify(loop.hinweise([raw])).includes("UNTRUSTED"));
    now=209999;
    assert.deepEqual(loop.hinweise([]),[]);
    now++;
    assert.match(loop.hinweise([])[0].content,/390 Sekunden/);
    now=305000;
    assert.deepEqual(loop.hinweise([]),[]);
    now=510000;
    assert.match(loop.hinweise([])[0].content,/90 Sekunden/);
    assert.equal(loop.darfWeiter(),true);
    now=600000;
    assert.equal(loop.darfWeiter(),false);
  } finally {
    Date.now=original;
    if(seconds===undefined) delete process.env.LUKAS_TASK_SECONDS;
    else process.env.LUKAS_TASK_SECONDS=seconds;
  }
});

test("Only identical in-flight reads within one authorized scope share work", async () => {
  const name="github_read_path";
  const request = {repo:"demo", paths:["one","two"]};
  let loads = 0;
  const readFile = async () => "revision "+(++loads);
  await m.mitErgebnisAblage(async () => {
    const start = () => m.readOnce(name, request, readFile);
    const [x,y,z] = await Promise.all([start(),m.readOnce(name,{paths:["one","two"],repo:"demo"},readFile),start()]);
    assert.equal(x,"revision 1");
    assert.equal(y,x);
    assert.equal(z,x);
    assert.equal(await start(),x);
    assert.equal(loads,1);
    assert.equal(await m.readOnce(name,{...request, paths:["two","one"]},readFile),"revision 2");
    assert.equal(await m.mitErgebnisAblage(start),"revision 3");
    assert.equal(await start(),x);
    for(const n of ["query_memory","email_read","mcp_call","email_send","unknown"]){
      const [a,b]=await Promise.all([m.readOnce(n,{},readFile),m.readOnce(n,{},readFile)]);
      assert.notEqual(a,b);
    }
    assert.equal(m.leseCacheStand().eintraege,2);
  });
  assert.equal(m.leseCacheStand().eintraege,0);
  assert.notEqual(await m.readOnce(name,request,readFile),await m.readOnce(name,request,readFile));
});
test("A late response cannot resurrect stale evidence after a write",async()=>{
  await m.mitErgebnisAblage(async()=>{
    const first = Promise.withResolvers();
    const next = Promise.withResolvers();
    const call = (load,signal) => m.readOnce("fetch_url",{url:"https://read.example"}, load,signal);
    const old = call(()=>first.promise);
    m.invalidateReads();
    const fresh = call(()=>next.promise);
    first.resolve("before");
    assert.equal(await old,"before");
    assert.equal(m.leseCacheStand().eintraege,0);
    const sibling=call(async()=>{throw Error("old finally deleted its successor")});
    next.resolve("after");
    assert.deepEqual(await Promise.all([fresh,sibling]),["after","after"]);
    assert.equal(await call(async()=>"stale"),"after");
    m.invalidateReads();
    const controller=new AbortController();
    const firstSignal=call(async()=>"cancelled",controller.signal);
    const other=call(async()=>"separate");
    controller.abort();
    await assert.rejects(firstSignal,{name:"AbortError"});
    assert.equal(await other,"separate");
    assert.equal(await call(async()=>"should not run"),"separate");
    await assert.rejects(call(async()=>"must not run",controller.signal),{name:"AbortError"});
  });
});
test("Concurrent errors, partial batches and missing search results are never cached",async()=>{
  await m.mitErgebnisAblage(async()=>{
    const call=load=>m.readOnce("web_search",{query:"papers"},load);
    let started=0;
    const failure=async()=>{started++;throw Error("unavailable")};
    const settled=await Promise.allSettled([call(failure),call(failure)]);
    assert.ok(settled.every(x=>x.status==="rejected"));
    assert.equal(started,1);
    for(const response of ["───── file1 ─────\nOK\n───── file2 ─────\n[Fehler: timeout]",
      "Websuche fehlgeschlagen; keine Suchergebnisse verifiziert.", "Websuche derzeit nicht erfolgreich: Seite fehlt",
      "Websuche und Railway-Browser derzeit nicht erreichbar."]) {
      assert.equal(await call(async()=>response),response);
      assert.equal(m.leseCacheStand().eintraege,0);
    }
    assert.equal(await call(async()=>"verified"),"verified");
    assert.equal(m.leseCacheStand().eintraege,1);
  });
});
