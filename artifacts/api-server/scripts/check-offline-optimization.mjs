// SPDX-License-Identifier: AGPL-3.0-only
// Run from artifacts/api-server. No provider, database or credentials required.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { join } from "node:path";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { test } from "node:test";

const dir = mkdtempSync(join(process.cwd(), ".local-tests-"));
const stub = join(dir, "stub.mjs");
let m;
try {
  writeFileSync(stub, "export const logger={info(){},warn(){},error(){},debug(){}}; export const openai={};");
  const core = "../../lib/lukas-core/src/";
  const paths = ["./src/lib/lukas-prompt-selection", "./src/lib/tool-selection", "./src/lib/lukas-tool-catalog", "./src/lib/chat-work-state",
    ...["usage/job", "usage/work-budget", "hooks", "agent/agent-loop", "model/usage", "model/context-window", "model/stream", "model/compact", "model/model-client"].map(p => core + p)];
  await build({
    stdin: { contents: paths.map(p => 'export * from "' + p + '";').join("\n"), loader: "ts", resolveDir: process.cwd() },
    bundle: true, format: "esm", platform: "node", outfile: join(dir, "unit.mjs"),
    alias: { "@workspace/integrations-openai-ai/fetch": new URL("../../../lib/integrations-openai-ai/src/fetch.ts", import.meta.url).pathname, "@workspace/integrations-openai-ai": stub },
    plugins: [{ name: "no-io", setup(b) { b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: stub })); } }],
  });
  m = await import(join(dir, "unit.mjs"));
} finally { rmSync(dir, {recursive:true, force:true}); }

const usage = { prompt_tokens:100, completion_tokens:9, cache_read_input_tokens:25, cache_creation_input_tokens:5,
  prompt_tokens_details:{cached_tokens:25,cache_creation_tokens:5} };
test("Converse, Anthropic, LiteLLM and compatible chat aliases agree", () => {
  for (const raw of [usage, {inputTokens:70,outputTokens:9,cacheReadInputTokens:25,cacheWriteInputTokens:5},
    {inputTokens:70,outputTokens:9,cacheReadInputTokenCount:25,cacheWriteInputTokenCount:5},
    {input_tokens:70,output_tokens:9,cache_read_input_tokens:25,cache_creation_input_tokens:5},
    {prompt_tokens:100,completion_tokens:9,prompt_tokens_details:{cached_tokens:25,cache_write_tokens:5}}]) {
    assert.deepEqual(m.normalizeUsage(raw),{total:100,receipt:{eingabe:70,ausgabe:9,cacheLesen:25,cacheSchreiben:5}});
  }
  assert.equal(m.normalizeUsage({input_tokens:100,output_tokens:9,input_tokens_details:{cached_tokens:25}}).receipt.eingabe,75);
});
test("Missing measurements remain null in receipts, malformed usage rejected", () => {
  assert.deepEqual(m.normalizeUsage({prompt_tokens:10,completion_tokens:0}).receipt,
    {eingabe:10,ausgabe:0,cacheLesen:null,cacheSchreiben:null});
  for (const raw of [null,{}, {...usage,prompt_tokens:29},{...usage,completion_tokens:-1},{...usage,prompt_tokens:NaN}])
    assert.equal(m.normalizeUsage(raw),undefined);
});
test("SSE snapshots retain cache details and do not sum duplicate totals", async () => {
  const events=[{usage},{usage:{prompt_tokens:100,completion_tokens:10,prompt_tokens_details:{text_tokens:70}}}];
  const body=new Response(events.map(x=>"data: "+JSON.stringify(x)+"\r\n\r\n").join("")+"data: [DONE]").body;
  const stream=await m.leseChatStrom(body,()=>{});
  assert.equal(stream.usage.prompt_tokens_details.cached_tokens,25);
  assert.deepEqual(m.merkeVerbrauch("mock",stream.usage,"local"),{rein:100,raus:10,cacheRead:25,cacheWrite:5,measured:true});
  assert.deepEqual(m.verbrauchsUebersicht().find(x=>x.model==="mock"),{model:"mock",rein:70,raus:10,ausCache:25,inCache:5,aufrufe:1});
});
const select=t=>m.waehleWerkzeuge(m.LUKAS_TOOLS,t).map(x=>x.function.name);
test("English web discovery, German search and negative local controls",()=>{
  for (const t of ["Search the web for recent papers","Search online for research","Find recent studies","Look up housing prices online","Suche aktuelle Quellen"])
    assert.ok(select(t).includes("web_search"),t);
  for (const t of ["Search my inbox","Search the repository for files","Hi","Write a report"])
    assert.ok(!select(t).includes("web_search"),t);
  assert.ok(!select("Write a report").includes("github_read_path"));
  assert.ok(select("Search the repository").includes("github_read_path"));
  assert.equal(m.mergeDiscoveredTools([],m.LUKAS_TOOLS,new Set(["web_search"])).some(t=>t.function.name==="web_search"),false);
});
test("In a chat the search is there whenever the answer may need it, also with typos",()=>{
  for (const t of ["Wie teier isz eine superior vape","Was kpstet ein ipohne 18","Wer hat gestern gewonnen?","How mcuh is a Model Y","Welcher Laden hat noch offen"]) assert.ok(m.mayNeedWeb(t),t);
  for (const t of ["Hallo","Danke!","Search my inbox","Zeig mir neue Anfragen","Wie viele E-Mails habe ich heute?","Erklär mir das ohne Internet","Bitte nicht googeln: was ist 2+2?"]) assert.ok(!m.mayNeedWeb(t),t);
});
test("Oversized single turn preserves the full prefix and system instruction order",()=>{
  const messages=[{role:"system",content:"s"},{role:"user",content:"x".repeat(250000)},{role:"system",content:"check"}];
  assert.equal(m.passeKontextAn(messages).messages,messages);
});
test("Deduplication keeps IDs, turn boundaries, recent results and original history",()=>{
  const tool=i=>({role:"tool",tool_call_id:String(i),content:"X".repeat(1500)});
  const turn={role:"user",content:"go"};
  const a=[turn,tool(0),tool(1),turn,tool(2),tool(3),tool(4)];
  const b=m.verdichteWerkzeugErgebnisse(a);
  assert.equal(b[2].tool_call_id,"1");
  assert.ok(b[2].content.length<100);
  assert.equal(a[2].content.length,1500);
  for(const i of [0,1,3,4,5,6]) assert.equal(b[i],a[i]);
});
test("Time hints once per stage, repeat suppression only without intervening work",()=>{
  const now=Date.now;
  try {
    let ms=0; Date.now=()=>ms; process.env.LUKAS_TASK_SECONDS="100";
    const loop=new m.Arbeitsschleife();
    assert.equal(loop.allowContinuation("continue"),true);
    assert.equal(loop.allowContinuation(" continue "),false);
    ms=50000;
    assert.equal(loop.hinweise([{name:"a",arguments:"{}"}]).length,1);
    assert.equal(loop.allowContinuation("continue"),true);
    assert.equal(loop.hinweise([]).length,0);
    ms=86000; assert.equal(loop.hinweise([]).length,1);
    assert.equal(loop.allowContinuation("another"),false);
    ms=100000; assert.equal(loop.darfWeiter(),false);
    delete process.env.LUKAS_TASK_SECONDS;
    assert.equal(new m.Arbeitsschleife().remainingMs(),Infinity);
  } finally { Date.now=now; delete process.env.LUKAS_TASK_SECONDS; }
});
test("Explicit stop aborts only the active conversation, does not mask unrelated errors",async()=>{
  const aborted=m.withChatCancellation(30,s=>new Promise((_,reject)=>s.addEventListener("abort",()=>reject(s.reason))));
  m.stopConversationWork(30);
  assert.equal(await aborted,undefined);
  assert.equal(await m.withChatCancellation(30,()=>assert.fail()),undefined);
  assert.equal(await m.withChatCancellation(31,async()=>17),17);
  await assert.rejects(m.withChatCancellation(31,async()=>{throw Error("ordinary")}),/ordinary/);
});

test("SSE null placeholders cannot erase known counters", async () => {
  const events=[{usage: {prompt_tokens:100,prompt_tokens_details:{cached_tokens:25}}},
    {usage:{completion_tokens:10,prompt_tokens_details:{cached_tokens:null,cache_creation_tokens:5}}}];
  const body=new Response(events.map(x=>"data: "+JSON.stringify(x)+"\n\n").join("")+"data: [DONE]\n\n").body;
  const stream=await m.leseChatStrom(body,()=>{});
  assert.deepEqual(m.normalizeUsage(stream.usage).receipt,{eingabe:70,ausgabe:10,cacheLesen:25,cacheSchreiben:5});
});
test("Mixed cache aliases cannot fabricate fresh input", () => {
  for (const details of [true, 1, [], "bad"]) {
    assert.equal(m.normalizeUsage({...usage,prompt_tokens_details:details}),undefined);
    assert.equal(m.normalizeUsage({...usage,input_tokens_details:details}),undefined);
  }
  assert.equal(m.normalizeUsage({...usage,cache_write_input_tokens:6}),undefined);
  assert.equal(m.normalizeUsage({...usage,cache_read_input_tokens:0}), undefined);
  assert.equal(m.normalizeUsage({...usage,cache_creation_input_tokens:6}), undefined);
  assert.equal(m.normalizeUsage({...usage,prompt_tokens_details:{}, input_tokens_details:{cached_tokens:24}}), undefined);
  assert.equal(m.normalizeUsage({...usage,prompt_tokens_details:{cached_tokens:false}}), undefined);
  assert.equal(m.normalizeUsage({prompt_tokens:12,completion_tokens:2,prompt_tokens_details:{},input_tokens_details:{cached_tokens:7}}).receipt.eingabe,5);
});
test("Deadline abort is distinct from user stop and cannot cancel the next turn",async()=>{
  assert.equal(await m.withChatCancellation(909,()=>assert.fail("expired task dispatched"),0),undefined);
  let reason;
  const result=await m.withChatCancellation(909,signal=>new Promise((_,reject)=>{
    signal.addEventListener("abort",()=>{reason=signal.reason.name;reject(signal.reason)});
  }),12);
  assert.equal(result,undefined);
  assert.equal(reason,"TimeoutError");
  assert.equal(m.stoppWuensche.has(909),false);
  assert.equal(await m.withChatCancellation(909,async()=>"fresh"),"fresh");
});
test("Deadline discards a late result even for an uncooperative provider",async()=>{
  assert.equal(await m.withChatCancellation(910,async()=>{
    await new Promise(resolve=>setTimeout(resolve,25));
    return "stale";
  },5),undefined);
});
test("English first-turn search agrees with prompt, excluding quotes and private operations",()=>{
  for (const [task, offers] of [
    ["Search the web for historical maps",true],["Please find online sources for adoption rates",true],
    ["Could you search online for research papers?",true],["Find recent studies",true],
    ["Do not search the web for my name",false],["Search my inbox for the phrase 'search online'",false],
    ["Search the repository for web search",false],["Explain how to search the web",false],
    ["Suche im Internet nach Solarmodulen",true]]) {
    assert.equal(select(task).includes("web_search"),offers,task);
    assert.equal(m.waehleLukasPrompt(task).module.includes("web"),offers,task);
  }
});

test("Never execute tool calls after EOF, lost fragments or output limits", async () => {
  const part = 'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"save"}}]}}]}\n\n';
  const finish = reason => 'data: {"choices":[{"finish_reason":"' + reason + '"}]}\n\n';
  const done = "data: [DONE]\n\n";
  const parse = tail => m.leseChatStrom(new Response(part + tail).body, () => {});
  for (const tail of ["", "data: {\n\n" + done, finish("length")+done, finish("content_filter")])
    await assert.rejects(parse(tail), /Incomplete tool/);
  for (const tail of [done, finish("tool_calls")]) assert.equal((await parse(tail)).toolCalls[0].name,"save");
});

test("Only explicit streaming rejections allow a single unmetered retry", async () => {
  const fetch = globalThis.fetch;
  const env = {...process.env};
  try {
    process.env.OPENROUTER_API_KEY = "test";
    process.env.GEMINI_API_KEY = "test";
    for (const provider of ["local", "google"]) {
      const input = {route:{provider, model:provider==="local"?"moonshotai/kimi-k3":"gemini-3.1-pro",profile:"general",reason:"test"},
        messages:[{role:"user",content:"Hello"}],onDelta:()=>{}};
      for (const [body, retry] of [
        ["context limit exceeded",false], ["invalid tools",false],
        ['{"error":{"param":"tools","message":"streaming unsupported"}}',false],
        ["streaming is not supported",true], ["unknown parameter: stream_options", true],
        ['{"error":{"param":"stream_options.include_usage"}}',true]
      ]) {
        const sent=[];
        globalThis.fetch=async (_,init)=>{
          sent.push(JSON.parse(init.body).stream);
          return new Response(body,{status:400});
        };
        await assert.rejects(m.callLukasModel(input), /400/);
        assert.deepEqual(sent,retry?[true,false]:[true]);
      }
    }
  } finally { globalThis.fetch=fetch; process.env=env; }
});

test("hidden output agrees across a hold, observer, daily meter and model result", async () => {
  const raw = { ...usage, completion_tokens:5, total_tokens:125 };
  let billed, observed, daily;
  const route = {model:"test-hidden",provider:"local"};
  m.setUsageTables(false);
  m.setDailyBudgetHooks(async v => { daily = v; });
  try {
    const result = await m.withAttemptObserver(v => { observed = v; }, () => m.measureModelCall({
      route, messages:[], settle:async v => { billed = v.usage; },
    }, "test", async () => m.recordUsage(route.model, raw, route.provider)));
    assert.deepEqual([billed.ausgabe, observed.output, daily.raus, result.raus], [25,25,25,25]);
    assert.deepEqual([result.rein, daily.rein, observed.cacheRead, observed.cacheWrite], [100,70,25,5]);
    assert.equal(raw.completion_tokens, 5);
    await m.withAttemptObserver(v => { observed = v; }, () => m.measureModelCall({
      route, messages:[], settle:async v => { billed = v.usage; },
    }, "test", async () => {
      m.recordCallUsage({eingabe:100,ausgabe:5,cacheLesen:null,cacheSchreiben:null});
      m.recordProviderReceipt({usage:raw});
    }));
    assert.deepEqual([billed.ausgabe, observed.output], [25,25]);
  } finally { m.setDailyBudgetHooks(undefined); m.setUsageTables(true); }
});
test("hidden output never doubles counted reasoning, invents cached input or reduces output", () => {
  const native = {input_tokens:70, cache_read_input_tokens:25, cache_creation_input_tokens:5, output_tokens:5};
  for (const total_tokens of [NaN, Infinity, -1, 100, 104, 125.5, "125", Number.MAX_SAFE_INTEGER+1])
    assert.equal(m.normalizeUsage({...native,total_tokens}).receipt.ausgabe,5);
  for (const output_tokens of [5,25])
    assert.equal(m.normalizeUsage({...native,output_tokens,total_tokens:125}).receipt.ausgabe,25);
});

test("a measured search fee stays separate from a reported amount and a work hold", async () => {
  const route = {model:"gpt-6-luna",provider:"openai"};
  let settled;
  m.setUsageTables(false);
  try {
    await m.measureModelCall({route, messages:[], settle:async v=>{settled=v;}}, "test", async () => {
      m.recordCallUsage({eingabe:20000,ausgabe:400,cacheLesen:0,cacheSchreiben:0});
      m.recordProviderReceipt({search:{count:1,feeMicros:10000,estimatedMicros:12200}});
    });
    assert.equal(settled.reportedUsd, undefined);
    assert.deepEqual(m.chargeFor(route,settled,{}),{micros:12200,basis:"list"});
    assert.equal(m.chargeFor(route, {...settled,reportedUsd:0.03},{}).micros,30000);
    assert.equal(m.chargeFor(route, {...settled,searchFeeMicros:-1},{}),undefined);
  } finally { m.setUsageTables(true); }
});
