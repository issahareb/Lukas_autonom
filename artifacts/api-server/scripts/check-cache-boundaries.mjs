// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * What does a conversation really read from the cache? No paid calls: a stand-in for the OpenAI
 * cache follows the documented rules of GPT-5.6 and later (what is stored, what is looked up, what
 * each token costs), and the real model client sends its requests to it. The numbers show whether
 * entries are found again; they are not a forecast of the bill.
 * Rules: https://developers.openai.com/api/docs/guides/prompt-caching (read 2026-12-29)
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(process.cwd(), ".cache-boundaries-"));
const stub = join(dir, "stub.mjs"), entry = join(dir, "entry.mjs");
writeFileSync(stub, `
export const logger = { info(data, text){ globalThis.__log?.(data, text); }, warn(){}, error(){}, debug(){} };
export const recordDailyUsage = async () => {};
export const pool = {}; export const sendEmail = async () => {}; export const requesterName = () => "";
export default class FakeOpenAI { constructor() { return openai; } }
export const openai = { responses: { create: async r => globalThis.__provider(r) } };`);
writeFileSync(entry, `export { callLukasModel } from "../src/lib/ai/model-client.ts";
export { withUsageJob } from "../src/lib/usage-job.ts";
export { fitContextWithStats } from "../../../lib/lukas-core/src/model/context-window.ts";
export { compactToolResults, handoffCandidates, immediateCompactChars } from "../../../lib/lukas-core/src/model/compact.ts";
export { readResultSlice, resultCapacity, revokeToolResults, storeResult } from "../../../lib/lukas-core/src/model/result-store.ts";
export { withLaterTools } from "../../../lib/lukas-core/src/model/request-prefix.ts";
export { transcriptLines } from "../src/lib/phone-enquiries.ts";`);

const tokens = text => Math.ceil(text.length / 4);
/** The request as a list of pieces in the order the provider reads them, with the documented places. */
function layout(request) {
  const pieces = [], explicit = [], eligible = [];
  if (request.tools) pieces.push(JSON.stringify(request.tools));
  const items = request.input;
  const firstOther = items.findIndex(i => !["system", "developer"].includes(i.role));
  const initialEnd = firstOther < 0 ? items.length - 1 : firstOther - 1;
  items.forEach((item, index) => {
    const blocks = typeof item.content === "string" ? [{ type: "input_text", text: item.content }]
      : Array.isArray(item.content) ? item.content : [item];
    for (const { prompt_cache_breakpoint: mark, ...block } of blocks) {
      pieces.push(`${item.role ?? item.type}:${JSON.stringify(block)}`);
      if (mark) explicit.push(pieces.length);
    }
    const lastOutput = item.type === "function_call_output" && items[index + 1]?.type !== "function_call_output";
    if (item.role === "user" || lastOutput || index === initialEnd) eligible.push(pieces.length);
  });
  return { pieces, explicit, eligible };
}
function cache() {
  const stored = new Set(), sum = { read: 0, write: 0, plain: 0, requests: [] };
  const receive = request => {
    const { pieces, explicit, eligible } = layout(request);
    const implicit = request.prompt_cache_options?.mode !== "explicit";
    const space = [request.model, request.prompt_cache_key, request.reasoning?.effort].join("|");
    const size = n => pieces.slice(0, n).reduce((s, p) => s + tokens(p), 0);
    const name = n => space + "\n" + pieces.slice(0, n).join("\n");
    const look = [...explicit.slice(0, 2), ...explicit.slice(-50), ...(implicit ? eligible.slice(-21) : [])];
    const read = Math.max(0, ...look.filter(n => stored.has(name(n))).map(size));
    const places = [...explicit.slice(implicit ? -3 : -4), ...(implicit ? eligible.slice(-1) : [])].filter(n => size(n) >= 1024);
    const end = Math.max(read, ...places.map(size));
    for (const n of places) stored.add(name(n));
    const total = size(pieces.length);
    sum.read += read; sum.write += end - read; sum.plain += total - end;
    sum.requests.push({ read, write: end - read, plain: total - end, body: request });
    return { output: [], output_text: "Antwort.", status: "completed",
      usage: { input_tokens: total, output_tokens: 5, input_tokens_details: { cached_tokens: read, cache_write_tokens: end - read } } };
  };
  return { sum, receive, share: () => sum.read / (sum.read + sum.write + sum.plain),
    cost: () => (sum.read * 0.1 + sum.write * 1.25 + sum.plain) / (sum.read + sum.write + sum.plain) };
}

let failed = 0;
const check = (text, value) => { if (!value) { failed++; console.error("FEHLER — " + text); } };
const report = (text, c) => console.log(`${text}: ${(c.share() * 100).toFixed(0)} % read, input costs ${(c.cost() * 100).toFixed(0)} % of the list price`);

try {
  await build({ entryPoints: [entry], outfile: join(dir, "test.mjs"), bundle: true, format: "esm", platform: "node", logLevel: "silent",
    alias: { "openai": stub, "@workspace/integrations-openai-ai/fetch": new URL("../../../lib/integrations-openai-ai/src/fetch.ts", import.meta.url).pathname, "@workspace/integrations-openai-ai": stub, "@workspace/db": stub },
    plugins: [{ name: "providers", setup(b) {
      b.onResolve({ filter: /(^|\/)(logger|daily-budget|email|sales)$/ }, () => ({ path: stub }));
    } }] });
  const { callLukasModel, transcriptLines, withUsageJob, fitContextWithStats, withLaterTools,
    compactToolResults, handoffCandidates, immediateCompactChars, readResultSlice, resultCapacity,
    revokeToolResults, storeResult } = await import(pathToFileURL(join(dir, "test.mjs")));
  for (const key of Object.keys(process.env)) if (/^LUKAS_/.test(key)) delete process.env[key];
  const filler = (label, n) => Array.from({ length: n }, (_, i) => `${label} ${i} lorem ipsum dolor.`).join(" ");
  const soul = filler("Rule", 1200);
  const tools = Array.from({ length: 12 }, (_, i) => ({ type: "function", function: { name: `tool_${i}`, description: filler("Use", 12), parameters: { type: "object", properties: {} } } }));
  const route = model => ({ provider: "openai", model, profile: "general", reason: "test" });
  const system = turn => ({ role: "system", content: `${soul}<<<LUKAS_CACHE_TRENNER>>>Mood ${turn}. ${filler(`Memory ${turn}`, 60)}` });

  /** One turn: question, two tool rounds, answer. Only question and answer enter the history. */
  async function turn(history, id, number, model, extra = {}) {
    const convo = [system(`${id}-${number}`), ...history, { role: "user", content: `Question ${id}-${number}? ${filler("Detail", 10)}` }];
    history.push(convo.at(-1));
    for (let round = 0; round < 3; round++) {
      await callLukasModel({ route: route(model), quelle: "chat", cacheKey: `lukas-${id}`, allowFallback: false, tools, messages: convo });
      if (round === 2) break;
      const call = `call_${id}_${number}_${round}`;
      convo.push({ role: "assistant", content: "", tool_calls: [{ id: call, type: "function", function: { name: "tool_1", arguments: "{}" } }] },
        { role: "tool", tool_call_id: call, content: filler(`Result ${round}`, 40) });
    }
    if (extra.correction) {
      convo.push({ role: "assistant", content: "Done." }, { role: "system", content: "Name only proven results." });
      await callLukasModel({ route: route(model), quelle: "chat", cacheKey: `lukas-${id}`, allowFallback: false, tools: [], idleTools: tools, messages: convo });
    }
    history.push({ role: "assistant", content: filler(`Answer ${number}`, 60) });
  }

  // 1. A conversation: from the second message on, the beginning AND the earlier questions are read.
  {
    const c = cache(); globalThis.__provider = c.receive;
    const history = [];
    for (let n = 1; n <= 6; n++) await turn(history, "a", n, "gpt-6.1-terra");
    const first = c.sum.requests.filter((_, i) => i % 3 === 0);
    report("Chat, six messages", c);
    check("the first request of every later message reads the stable beginning", first.slice(1).every(r => r.read > 8000));
    check("the read part grows with the conversation", first.slice(2).every((r, i) => r.read > first[i + 1].read));
    check("a conversation reads at least 85 percent", c.share() > 0.85);
    // 2. Another conversation starts with the same instructions.
    const before = c.sum.requests.length;
    await turn([], "b", 1, "gpt-6.1-terra");
    check("a new conversation reads the instructions of the previous one", c.sum.requests[before].read > 8000);
    // 3. The correction repeats the round before it, with the tools locked.
    await turn([], "c", 1, "gpt-6.1-terra", { correction: true });
    const correction = c.sum.requests.at(-1);
    check("the correction continues from the cache", correction.read > 8000);
    check("the correction cannot call a tool", correction.body.tool_choice === "none");
    check("nothing else locks the tools", c.sum.requests.slice(0, -1).every(r => !("tool_choice" in r.body)));
  }

  // 4. The note of a running phone call: written anew every few seconds while the call grows.
  {
    const c = cache(); globalThis.__provider = c.receive;
    const fragments = [];
    for (let update = 0; update < 16; update++) {
      for (let i = 0; i < 25; i++) fragments.push({ role: i % 2 ? "assistant" : "user", text: `Part ${fragments.length} of the call, a short phrase`, startMs: fragments.length * 800, endMs: fragments.length * 800 + 700 });
      const content = transcriptLines(JSON.stringify({ fragments, truncated: false }));
      await callLukasModel({ route: route("gpt-6-luna"), quelle: "telefon", allowFallback: false, tools: [], cacheKey: "lukas-telefon-notiz-1", growingText: true,
        messages: [{ role: "system", content: filler("Extract", 60) }, { role: "user", content }] });
      const sent = c.sum.requests.at(-1).body.input.at(-1).content;
      const arrived = typeof sent === "string" ? sent : sent.map(b => b.text).join("");
      assert.deepEqual(arrived.split("\n").flatMap(line => JSON.parse(line).fragments), fragments, "the whole call arrives, also a long one");
    }
    report("Phone note, sixteen updates", c);
    check("the phone note reads at least 75 percent", c.share() > 0.75);
  }

  // 5. A single question without tools stores nothing but the reusable instructions.
  {
    const c = cache(); globalThis.__provider = c.receive;
    await callLukasModel({ route: route("gpt-6-luna"), quelle: "telefon", allowFallback: false, tools: [],
      messages: [{ role: "system", content: "Short rule." }, { role: "user", content: filler("Text", 900) }] });
    check("a one-off call writes nothing to the cache", c.sum.write === 0 && c.sum.plain > 1024);
  }

  // 5b. A long task: many rounds, long results, tools found on the way. Everything in one turn.
  {
    const tool = name => ({ type: "function", function: { name, description: filler("Use", 12), parameters: { type: "object", properties: {} } } });
    const names = list => (list ?? []).map(t => t.name);
    async function task({ long, late = {}, gone, model = () => "gpt-6.1-terra", provider = c => c.receive }) {
      const c = cache(), logged = []; globalThis.__provider = provider(c);
      globalThis.__log = (data, text) => { if (text === "Little read from the cache") logged.push(data.changed); };
      await withUsageJob("chat", 1, async () => {
        let mine = [...tools, tool("lies_ergebnis")];
        const convo = [system("task"), { role: "user", content: `Do the long task. ${filler("Detail", 10)}` }];
        for (let round = 0; round < 14; round++) {
          if (late[round]) mine = [...mine, tool(late[round])];
          if (gone?.round === round) mine = mine.filter(t => t.function.name !== gone.name);
          await callLukasModel({ route: route(model(round)), quelle: "chat", cacheKey: "lukas-1", allowFallback: false, tools: mine, messages: convo });
          const calls = [`a${round}`, `b${round}`];
          convo.push({ role: "assistant", content: "", tool_calls: calls.map(id => ({ id, type: "function", function: { name: "tool_1", arguments: "{}" } })) },
            { role: "tool", tool_call_id: calls[0], content: filler(`Result ${round}`, Math.ceil(long / 28)) }, { role: "tool", tool_call_id: calls[1], content: "ok" });
        }
      });
      globalThis.__log = undefined;
      return { c, logged, bodies: c.sum.requests.map(r => r.body) };
    }
    const short = await task({ long: 2000 }), long = await task({ long: 6000 });
    report("Long task, short results", short.c); report("Long task, long results", long.c);
    check("a long task with long results reads at least 80 percent", long.c.share() > 0.8);
    check("the newest results are always complete", long.bodies.every(b => !b.input.filter(i => i.type === "function_call_output").slice(-2).some(i => i.output.includes("[…gekürzt…]"))));
    check("old results are shortened, together", long.bodies.at(-1).input.filter(i => i.output?.includes("[…gekürzt…]")).length >= 6
      && new Set(long.bodies.map(b => b.input.filter(i => i.output?.includes("[…gekürzt…]")).length)).size <= 4);

    // A cold gateway never reuses a previous entry, but charges for writes.
    const cold = await task({ long: 2000, provider: c => req => {
      const reply = cache().receive(req);
      c.sum.requests.push({body:req});
      return reply;
    } });
    assert.deepEqual(cold.bodies.slice(0,6).map(r => r.prompt_cache_options.mode),
      ["implicit","implicit","implicit","explicit","explicit","implicit"]);
    assert.equal(cold.bodies.length, 14, "no paid probe");
    const probe = cold.bodies[3];
    assert.deepEqual(probe.tools, short.bodies[3].tools);
    assert.deepEqual(probe.input, short.bodies[3].input);
    const auto = cache().receive({...probe, prompt_cache_options:{mode:"implicit"}});
    assert.ok(cache().receive(probe).usage.input_tokens_details.cache_write_tokens <
      auto.usage.input_tokens_details.cache_write_tokens, "fewer writes with identical content");
    const warm = await task({ long: 2000 });
    assert.ok(warm.bodies.every(b => b.prompt_cache_options.mode === "implicit"), "fresh job starts clean");

    const found = await task({ long: 2000, late: { 2: "found_first", 6: "found_second" } });
    report("Long task, tools found on the way", found.c);
    check("tools found on the way cost no second reading", found.c.share() > 0.85 && found.logged.length === 0);
    check("the front of the request stays the same", found.bodies.every(b => names(b.tools).join() === names(found.bodies[0].tools).join()));
    const places = b => b.input.flatMap((item, i) => item.type === "additional_tools" ? [`${b.input[i - 1].call_id}:${names(item.tools)}`] : []);
    check("a found tool stands behind the results of its round and stays there",
      places(found.bodies[2]).join() === "b1:found_first" && found.bodies.slice(6).every(b => places(b).join() === "b1:found_first,b5:found_second"));

    const denied = await task({ long: 2000, late: { 2: "found_first" }, gone: { round: 5, name: "found_first" } });
    check("a tool that is no longer allowed is gone everywhere", denied.bodies.slice(5).every(b => !JSON.stringify(b).includes("found_first")));

    // Every conversation has other tools for its task, but the same beginning.
    const shared = ["shared_ask", "shared_find"], talk = async (c, own, extra = {}) => {
      globalThis.__provider = c.receive;
      await withUsageJob("chat", 1, () => callLukasModel({ route: route("gpt-6.1-terra"), quelle: "chat", allowFallback: false, sharedTools: shared,
        tools: [...own.map(tool), ...[...shared].reverse().map(tool)], messages: [system("one"), { role: "user", content: `Question about ${own.join()}` }], ...extra }));
      return c.sum.requests.at(-1).body;
    };
    const together = cache(), mail = await talk(together, ["mail_read", "mail_send"]), web = await talk(together, ["web_search"]);
    check("only the tools of every conversation stand in front", names(mail.tools).join() === shared.join() && JSON.stringify(mail.tools) === JSON.stringify(web.tools));
    check("the tools of the task stand behind the instructions", mail.input[1].type === "additional_tools" && names(mail.input[1].tools).join() === "mail_read,mail_send" && names(web.input[1].tools).join() === "web_search");
    check("a new conversation with other tools reads the instructions from the cache", together.sum.read > 0);

    const alone = await talk(cache(), ["web_search"], { sharedTools: undefined });
    check("without shared tools nothing moves", names(alone.tools).length === 3 && alone.input.every(item => item.type !== "additional_tools"));

    // From here on the client keeps every tool at the front.
    const refusing = await task({ long: 2000, late: { 2: "found_first" }, provider: c => r => {
      if (JSON.stringify(r.input).includes('"additional_tools"')) throw Object.assign(new Error("Invalid value: 'additional_tools'."), { status: 400 });
      return c.receive(r);
    } });
    check("a gateway without appended tools gets them at the front", refusing.bodies.length === 14
      && refusing.bodies.slice(2).every(b => names(b.tools).includes("found_first") && !JSON.stringify(b.input).includes("additional_tools")));

    const independent = await task({ long: 2000, late: { 2: "found_first" }, model: () => "gpt-6-luna" });
    check("another model still appends tools after a refusal",
      independent.bodies.slice(2).some(b => JSON.stringify(b.input).includes('"additional_tools"')));

    const switched = await task({ long: 2000, model: round => round < 5 ? "gpt-6-luna" : "gpt-6.1-terra" });
    check("a miss is explained by its cause, without text", switched.logged.join() === "model");
    // More thinking after failures, then less again: the beginning stays, the level follows.
    const levels = async provider => {
      const c = cache(); globalThis.__provider = provider(c);
      await withUsageJob("chat", 1, async () => {
        const convo = [system("task"), { role: "user", content: "Do it." }];
        for (const [round, effort] of [undefined, undefined, "high", "high", undefined].entries()) {
          await callLukasModel({ route: route("gpt-6.1-terra"), quelle: "chat", allowFallback: false, tools, messages: convo, ...(effort ? { effort } : {}) });
          convo.push({ role: "assistant", content: "", tool_calls: [{ id: `e${round}`, type: "function", function: { name: "tool_1", arguments: "{}" } }] }, { role: "tool", tool_call_id: `e${round}`, content: "ok" });
        }
      });
      return c.sum.requests.map(r => r.body);
    };
    const changes = b => b.input.filter(item => item.type === "configuration_update").map(item => item.reasoning.effort);
    const thinking = await levels(c => c.receive), usual = thinking[0].reasoning.effort;
    check("the level at the top never changes within a turn", thinking.every(b => b.reasoning.effort === usual));
    check("a changed level stands behind the result that caused it", thinking.map(b => changes(b).join("+")).join() === `,,high,high,high+${usual}`);
    const plain = await levels(c => r => {
      if (JSON.stringify(r.input).includes('"configuration_update"')) throw Object.assign(new Error("Invalid value: 'configuration_update'."), { status: 400 });
      return c.receive(r);
    });
    check("a gateway without this item gets the level at the top", plain.map(b => b.reasoning.effort).join() === [usual, usual, "high", "high", usual].join() && plain.every(b => !changes(b).length));
  }

  // 5c. Results waiting to be shortened never push an earlier exchange out of the conversation.
  {
    const history = Array.from({ length: 12 }, (_, i) => [{ role: "user", content: `Question ${i}` }, { role: "assistant", content: filler("Answer", 90) }]).flat();
    const full = fitContextWithStats([...history, { role: "user", content: "Now" }]);
    const withWaiting = fitContextWithStats([...history, { role: "user", content: "Now" }, { role: "tool", tool_call_id: "x", content: "y".repeat(30_000) }], 1, 30_000);
    check("the same exchanges stay in view", full.weggelassen === withWaiting.weggelassen);
  }

  // Packing a long conversation preserves prior request bytes when an
  // instruction arrives after an existing exchange, including safety hints.
  {
    const history=Array.from({length:18},(_,i)=>[
      {role:"user",content:"Question "+i},{role:"assistant",content:filler("detail",250)}
    ]).flat();
    const messages=[system("packed"),...history,{role:"user",content:"Now"}];
    const hint={role:"system",content:"Stop this operation."};
    const before=fitContextWithStats(messages,1,0,true);
    const after=fitContextWithStats([...messages,hint],1,0,true);
    assert.ok(before.weggelassen>0);
    assert.deepEqual(after.messages,[...before.messages,hint]);
    assert.equal(after.weggelassen,before.weggelassen);
  }
  await withUsageJob("chat",9,async()=>{
    const a={name:"a"},b={name:"b"},c={name:"c"},d={name:"d"};
    const items=[{role:"system",content:"rule"},{type:"function_call_output",call_id:"x",output:"ok"}];
    withLaterTools("scope",[a,b],items);
    const first=withLaterTools("scope",[a,b,c,d],items);
    assert.deepEqual(withLaterTools("scope",[d,b,c,a],items),first);
    const changed=withLaterTools("scope",[d,{...a,description:"changed"}],items);
    assert.equal(changed.tools[0].description,"changed");
    assert.deepEqual(changed.input.at(-1).tools,[d]);
    assert.equal(changed.tools.length,1);
  });
  await withUsageJob("chat",10,async()=>{
    const msg=(id,content)=>({role:"tool",tool_call_id:id,content});
    const body="middle-evidence ".repeat(600);
    const group=[{role:"assistant",tool_calls:["1","2"].map(id=>({type:"function",id,function:{name:"fetch_url",arguments:"{}"}}))},
      msg("1",body),msg("2",body),msg("3","fresh"),msg("4","fresh")];
    const ids=handoffCandidates(group,true);
    assert.deepEqual([...ids].sort(),["1","2"]);
    const early=compactToolResults(group,true,undefined,40000,ids);
    assert.ok(early[1].content.includes("lies_ergebnis"));
    const longer=[...group,msg("5","x".repeat(45000)),msg("6","y"),msg("7","z")];
    const later=compactToolResults(longer,true,undefined,40000,ids);
    assert.deepEqual(later.slice(0,group.length),early);
    assert.equal(compactToolResults(group,true,{geschont:4},40000,ids)[1].content,body);
    assert.equal(compactToolResults(group,false,undefined,40000,ids)[1].content,body);
    revokeToolResults(new Set(["fetch_url"]),group);
    assert.doesNotMatch(JSON.stringify(compactToolResults(group,true,undefined,40000,ids)),/middle-evidence/);
  });
  await withUsageJob("chat",11,async()=>{
    const ref=storeResult("keep this exact original");
    const extra=Array.from({length:resultCapacity+4},(_,i)=>({role:"tool",tool_call_id:String(i),content:"x".repeat(8000)+i}));
    immediateCompactChars(extra,true);
    assert.match(readResultSlice(ref,0,500),/keep this exact original/);
  });
  // Synthetic tool results exercise the actual Responses adapter. Closing
  // one question must also close its duplicate-output reference space.
  await withUsageJob("chat",12,async()=>{
    const c=cache(); globalThis.__provider=c.receive;
    const body="unique-tool-data".repeat(100);
    const messages=[system(1),{role:"user",content:"first"}];
    for(const id of ["1","2","3"]){
      if(id==="3") messages.push({role:"user",content:"second"});
      messages.push({role:"assistant",content:"",tool_calls:[{type:"function",id,function:{name:"tool_1",arguments:"{}"}}]},
        {role:"tool",tool_call_id:id,content:body});
    }
    await callLukasModel({route:route("gpt-6-luna"),quelle:"chat",tools,messages,allowFallback:false});
    const out=c.sum.requests[0].body.input.filter(v=>v.type==="function_call_output");
    assert.deepEqual(out.map(v=>v.call_id),["1","2","3"]);
    assert.equal(out[0].output,body);
    assert.match(out[1].output,/Identical tool output/);
    assert.equal(out[2].output,body);
  });

  // 6. Customers stay apart, older models get the request they know, and a refusal costs no answer.
  {
    const c = cache(); globalThis.__provider = c.receive;
    const ask = extra => callLukasModel({ route: route("gpt-6.1-terra"), quelle: "chat", allowFallback: false, tools, messages: [system(1), { role: "user", content: "Hi" }], ...extra });
    await ask({ dataCategory: "enterprise", cacheKey: "enterprise-7-support" });
    check("a customer keeps the own cache", c.sum.requests.at(-1).body.prompt_cache_key === "enterprise-7-support");
    for (const model of ["gpt-5.5", "gpt-5.4-mini", "gpt-4.1"]) {
      await ask({ route: route(model), cacheKey: "lukas-9", tools: [], idleTools: tools });
      const body = JSON.stringify(c.sum.requests.at(-1).body);
      check(`${model} gets no newer fields`, !/prompt_cache_(options|breakpoint)|tool_choice/.test(body) && body.includes('"lukas-9"') && !body.includes('"tools"'));
    }
    let refusals = 0;
    globalThis.__provider = r => {
      if (r.prompt_cache_options) { refusals++; throw Object.assign(new Error("Unknown parameter: 'prompt_cache_options'."), { status: 400 }); }
      return c.receive(r);
    };
    check("a gateway without these fields still answers", (await ask()).content === "Antwort.");
    check("the plain request carries none of them", !/prompt_cache_(options|breakpoint)/.test(JSON.stringify(c.sum.requests.at(-1).body)));
    await ask();
    check("the refusal is remembered", refusals === 1);
    globalThis.__provider = c.receive;
    await ask({ route: route("gpt-6-luna") });
    check("a cache rejection on Terra leaves Luna enabled", !!c.sum.requests.at(-1).body.prompt_cache_options);
    await ask();
    check("Terra still remembers its own rejection", !c.sum.requests.at(-1).body.prompt_cache_options);
    await ask({ providerKey: "synthetic-account" });
    check("a platform refusal leaves another credential enabled", !!c.sum.requests.at(-1).body.prompt_cache_options);
    const platform = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
    try {
      process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "test-rotated-key";
      await ask();
      check("a rotated platform key does not inherit refusals", !!c.sum.requests.at(-1).body.prompt_cache_options);
    } finally {
      if (platform === undefined) delete process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
      else process.env.AI_INTEGRATIONS_OPENAI_API_KEY = platform;
    }
    const now = Date.now;
    try {
      Date.now = () => now() + 3_600_001;
      await ask();
      check("a temporary rejection expires", !!c.sum.requests.at(-1).body.prompt_cache_options);
    } finally { Date.now = now; }
  }
} finally { rmSync(dir, { recursive: true, force: true }); }

if (failed) { console.error(`${failed} Fehler bei den Cache-Grenzen.`); process.exit(1); }
console.log("OK — cache boundaries: conversations, new chats, corrections and phone notes read what they repeat.");
