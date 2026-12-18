// SPDX-License-Identifier: AGPL-3.0-only
// Unit tests. No provider, database or saved conversations.
import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";

const dir = mkdtempSync(join(process.cwd(), ".local-tests-"));
let m;
try {
  const outfile = join(dir, "context.mjs");
  const exports = ["./src/lib/ai/verdichten", "./src/lib/ai/ergebnis-ablage", "./src/lib/mcp-images",
    "./src/lib/result-reader", "./src/lib/lukas-prompt-auswahl", "./src/lib/werkzeug-auswahl", "./src/lib/lukas-tools-katalog"];
  await build({
    stdin:{ contents: exports.map(x => 'export * from "' + x + '";').join("\n"), loader:"ts", resolveDir:process.cwd() },
    outfile, platform:"node", format:"esm", bundle:true,
  });
  m = await import(outfile);
} finally { rmSync(dir,{recursive:true,force:true}); }
const tool = (id,content) => ({role:"tool",tool_call_id:String(id),content});
const fresh = [tool("b","b"),tool("c","c")];
const long = "x".repeat(1199) + "📄" + "evidence".repeat(620) + "✅" + "y".repeat(399);
const getRef = text => /ref:"(e[0-9a-f]{32})"/.exec(text)?.[1];
test("Old imports, new names, identity, scope, suffix and Unicode", async () => {
  assert.equal(m.compactToolResults,m.verdichteWerkzeugErgebnisse);
  assert.equal(m.charactersSaved,m.ersparnis);
  assert.equal(m.withResultStore,m.mitErgebnisAblage);
  assert.equal(m.selectTools,m.waehleWerkzeuge);
  assert.equal(m.readResultSlice,m.liesAusschnitt);
  await m.withResultStore(async () => {
    const source = [tool("a",long), ...fresh];
    const packed = m.compactToolResults(source);
    assert.ok(packed[0].content.isWellFormed());
    assert.match(packed[0].content,/offset:1199/);
    const ref = getRef(packed[0].content);
    assert.ok(ref);
    const read = m.readResultSlice(ref,1200,201);
    assert.ok(read.isWellFormed());
    assert.ok(read.includes("📄evidence"));
    assert.deepEqual(m.compactToolResults(packed),packed);
    assert.equal(source[0].content,long);
    assert.equal(packed[2],fresh[1]);
    assert.equal(packed[1],fresh[0]);
    assert.equal(getRef(m.compactToolResults(source,false)[0].content),undefined);
    assert.equal(m.needsResultReader(source),true);
    assert.equal(m.needsResultReader(source,{geschont:3}),false);
    assert.equal(m.needsResultReader(source,{abZeichen:10000}),false);
    assert.equal(m.needsResultReader([tool(1,long),tool(2,long)]),false);
    assert.equal(m.needsResultReader([tool(1,"a".repeat(1600)),...fresh]),false);
    assert.equal(m.needsResultReader(packed),false);
    const sliced = m.storeResult("A".repeat(199)+"😀end");
    const page = m.readResultSlice(sliced,0,200);
    assert.ok(page.isWellFormed());
    assert.match(page,/offset 199/);
    assert.ok(m.readResultSlice(sliced,199,200).endsWith("😀end"));
  });
});
test("Large copies collapse only in the same turn and only outside protected results", async () => {
  const user={role:"user",content:"another request"};
  const source=[tool(1,long),tool(2,long),tool(3,long+"!"),user,tool(4,long),tool(5,long),tool(6,long),tool(7,long)];
  const packed=m.compactToolResults(source);
  assert.ok(packed[1].content.length<100 && packed[5].content.length<100);
  assert.ok(packed[0].content.startsWith("x"));
  assert.ok(packed[2].content.endsWith("!"));
  assert.equal(packed[3],user);
  assert.ok(packed[4].content.startsWith("x"));
  assert.equal(packed[6],source[6]);
  assert.equal(packed[7],source[7]);
  assert.deepEqual(packed.map(x=>x.tool_call_id),source.map(x=>x.tool_call_id));
});
test("Every offered handle survives compaction of more than a full store", async () => {
  await m.withResultStore(async () => {
    const source=Array.from({length:m.resultCapacity+20},(_,i)=>tool(i, long+String(i)));
    const refs=m.compactToolResults([...source,...fresh]).map(r=>getRef(r.content)).filter(Boolean);
    assert.equal(refs.length,m.resultCapacity);
    for(const ref of refs) assert.ok(m.readResultSlice(ref,1200,300).includes("evidence"));
  });
});
test("Long MCP responses keep final diagnostics and explicitly mark the gap", () => {
  const render = (text,error=false) => m.mcpOutput({content:[{type:"text",text}], isError:error},"https://example.test","read");
  assert.equal(render("a".repeat(12000)).length,12000);
  const large="z".repeat(8899)+"😀"+"x".repeat(6000)+"😀"+"v".repeat(2895)+"END!";
  const view=render(large);
  assert.ok(view.isWellFormed() && view.length<=12000);
  assert.ok(view.startsWith("z") && view.endsWith("END!"));
  assert.match(view,/Zeichen ausgelassen/);
  assert.throws(()=>render(large,true), /END!/);
});
test("MCP connection metadata alone does not select the code and diagnostic modules",()=>{
  const header='Use mcp_call(server="files", tool="read_file", args={...}). ';
  const base=m.waehleLukasPrompt("Review the calendar");
  const plain=m.waehleLukasPrompt(header+"Review the calendar");
  const code=m.waehleLukasPrompt(header+"Debug the Python script");
  const admin=m.waehleLukasPrompt("Repariere den Server");
  assert.deepEqual(plain,base);
  assert.ok(code.module.includes("code") && code.module.includes("diagnose"));
  assert.ok(admin.module.includes("code"));
  assert.equal(plain.stabil,code.stabil);
  assert.ok(plain.stabil.includes("## FREIGABEN"));
});

test("Only a retrievable long result requests one reader with a stable schema prefix", async () => {
  const builtIn = name => m.LUKAS_TOOLS.find(t => t.function?.name === name);
  const old = [builtIn("mcp_call"), builtIn("mcp_find_tool")];
  const reader = builtIn("lies_ergebnis");
  const source = [tool("large",long), ...fresh];
  const copies = [tool("1","q".repeat(900)),tool("2","q".repeat(900)), ...fresh];
  const requests = [];
  const load = async (...args) => { requests.push(args); return [old[0], reader, builtIn("email_send")]; };
  const allowed = new Set();
  assert.equal(await m.ensureResultReader(old, allowed, copies, load),old);
  assert.equal(await m.ensureResultReader(old, allowed, source, load, {geschont:3}),old);
  assert.equal(await m.ensureResultReader(old, new Set(["lies_ergebnis"]), source, load),old);
  assert.deepEqual(await m.ensureResultReader([],allowed,source,load),[]);
  assert.equal(requests.length,0);
  const updated=await m.ensureResultReader(old,allowed,source,load);
  assert.deepEqual(updated,[...old,reader]);
  assert.equal(old.length,2);
  assert.equal(await m.ensureResultReader(updated,allowed,source,load),updated);
  assert.deepEqual(requests,[[undefined,["lies_ergebnis"]]]);
  assert.equal(await m.ensureResultReader(old,allowed,source,async()=>[]),old);
  assert.equal(await m.ensureResultReader(old,allowed,source,async()=>{
    allowed.add("lies_ergebnis");
    return [reader];
  }),old);
});

test("Consecutive complete duplicate lines preserve counts and exact status changes", async () => {
  const x = "✅ Processed tenant-local item, status unchanged.\r\n";
  const y = "⚠ Still pending after partial update\n";
  const original = x.repeat(115) + "revision 2 — canceled\r\n" + y.repeat(61) + "💬 check the source";
  const messages = [tool(1,original),...fresh];
  const before = structuredClone(messages);
  const output = m.compactToolResults(messages);
  assert.equal(m.needsResultReader(messages),false);
  assert.equal(output[0].content,x+"[…identische Zeile weitere 113 Mal…]\n"+x+
    "revision 2 — canceled\r\n"+y+"[…identische Zeile weitere 59 Mal…]\n"+y+"💬 check the source");
  assert.deepEqual(messages,before);
  assert.equal(m.compactToolResults(output), output);
  assert.equal(m.compactToolResults(messages,true,{geschont:3}),messages);
  assert.equal(m.charactersSaved(messages,output),original.length-output[0].content.length);
  assert.ok(output[0].content.isWellFormed());
  console.log("Repeated-line fixture (UTF-16 units)", original.length, "->",output[0].content.length);
  const irregular = Array.from({length:30},(_,i)=> i%2 ? x : x.replace("\r","")).join("");
  assert.equal(m.compactToolResults([tool(2,irregular),...fresh])[0].content,irregular);
  await m.withResultStore(async () => {
    const repeats=Array.from({length:m.resultCapacity},(_,i)=>tool(i,original+String(i)));
    const held=m.compactToolResults([tool("early",long), ...repeats,...fresh]);
    assert.ok(getRef(held[0].content), "foldable lines cannot crowd the original out of the store");
  });
  const longTable = original + "x".repeat(9000);
  await m.withResultStore(async () => {
    const src = [tool(2,longTable),...fresh];
    const packed = m.compactToolResults(src);
    const ref = getRef(packed[0].content);
    assert.ok(ref && m.needsResultReader(src));
    assert.equal(m.readResultSlice(ref,1100,600).split("\n").slice(1).join("\n"),longTable.slice(1100,1700));
  });
});
