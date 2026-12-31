// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Exercise the real async job scope, search, price table and analysis, with
// in-memory persistence and connector fixtures only. No provider or SQL.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

const dir = await mkdtemp(join(tmpdir(), "lukas-cost-"));
try {
  const mock = join(dir, "memory.mjs"), file = join(dir, "costs.mjs");
  await writeFile(mock, `
    export const jobs=new Map(), calls=[], servers=[];
    export const usageJobs={id:"id"}, usageCalls={}, logger={warn(){}};
    export const db={insert(table){return {values(row){
      if(table===usageCalls){calls.push(structuredClone(row));return Promise.resolve()}
      return {onConflictDoUpdate(){jobs.set(row.id,structuredClone(row));return Promise.resolve()}};
    }}}};
    export const activeServers=async()=>servers, MCP_TOOL_PREFIX="mcp__";
    export function reviewTool(){throw Error("unexpected review")}
    export function callMcpTool(){throw Error("unexpected invocation")}
  `);
  await build({stdin:{resolveDir:process.cwd(),contents:`
    export * from "./src/lib/usage-analysis";
    export * from "./src/lib/usage-job";
    export {drainUsageWrites} from "@workspace/lukas-core/usage/source";
    export {mcpFindTool} from "./src/lib/connector-discovery";
    export {compactLoadedMatch,discoveredToolNames} from "./src/lib/tool-selection";
    export {jobs,calls,servers} from "@workspace/db";
  `},outfile:file,bundle:true,platform:"node",format:"esm",logLevel:"silent",
    plugins:[{name:"offline",setup(b){
      b.onResolve({filter:/^(?:@workspace\/db|\.\/mcp|\.\/mcp-contract|\.\.\/logger)$/},()=>({path:mock}));
    }}]});
  const m=await import(pathToFileURL(file));
  const schema={type:"object",properties:{id:{type:"string"}}};
  const server=slug=>({slug,enabled:true,selectedTools:[],tools:[
    {name:"fixture_lookup",inputSchema:schema,description:"Lookup"},
    {name:"fixture_report",inputSchema:schema,description:"Report"},
  ]});
  m.servers.push(server("a"),server("b"));
  const target="mcp__b__fixture_lookup";
  const list=await m.mcpFindTool("fixture_");
  assert.equal(JSON.parse(list).argsByIndex.length,1);
  assert.equal(JSON.parse(list).matches.length,4);
  assert.deepEqual(m.discoveredToolNames(list),[]);
  const one=await m.mcpFindTool(target);
  assert.deepEqual(m.discoveredToolNames(one),[target]);
  const offered=[{type:"function",function:{name:target,parameters:schema}}];
  assert.equal(m.compactLoadedMatch(one,[],new Set()),one);
  assert.equal(m.compactLoadedMatch(one,offered,new Set([target])),one);
  assert.deepEqual(JSON.parse(m.compactLoadedMatch(one,offered,new Set())),{loaded:target});
  process.env.LUKAS_ISOLATED_WORKSPACE="workspace";
  assert.deepEqual(m.discoveredToolNames(await m.mcpFindTool(target)),[]);
  delete process.env.LUKAS_ISOLATED_WORKSPACE;
  process.env.LUKAS_COMPACT_DISCOVERY="0";
  assert.match(await m.mcpFindTool("fixture_lookup"),/Schema:/);
  delete process.env.LUKAS_COMPACT_DISCOVERY;

  const run=async(fail=false)=>m.measureModelCall({
    route:{model:"gpt-6.1-terra",provider:"openai"},messages:[],
  },fail?"start":"fallback",async()=>{
    m.recordCallUsage({eingabe:100,cacheLesen:100,cacheSchreiben:100,ausgabe:100});
    m.recordProviderReceipt({usage:{cost:0.001}});
    if(fail)throw Error("fixture");
  });
  await m.withUsageJob("chat",1,async()=>{
    m.recordToolSearch(true);
    await assert.rejects(run(true),/fixture/);
    await m.withUsageJob("unteragent",1,()=>run());
  });
  await m.withUsageJob("chat",2,()=>run());
  await m.drainUsageWrites();
  const jobs=[...m.jobs.values()],roots=jobs.filter(j=>!j.parentId);
  assert.equal(roots.length,2);
  assert.equal(m.calls.length,3);
  assert.deepEqual(roots[0].messung.meter,{attempts:1,children:1,searches:1,compactResults:1});
  const at=new Date("2026-01-02T13:00:00Z");
  for(const j of jobs){j.gestartetAt=at;j.beendetAt=new Date(+at+1000)}
  for(const c of m.calls)c.gestartetAt=at;
  const reviews=roots.map((j,i)=>({rootId:j.id,id:"r"+i,ergebnis:i?"fehlgeschlagen":"erfolgreich",erstelltAt:new Date(+at+2000)}));
  const analyze=(calls=m.calls,rs=reviews,js=jobs)=>m.analyzeUsage(js,calls,rs,"2026-01-02","2026-01-02",new Date("2026-01-04"));
  const a=analyze().kosten;
  assert.equal(a.all.estimatedUsdPerSolved,0.00219);
  assert.equal(a.all.reportedUsdPerSolved,0.003);
  assert.equal(a.all.failedCalls,1);
  assert.equal(a.discovery.estimatedMicros,1460);
  assert.equal(a.discovery.compactResults,1);
  assert.equal(analyze([...m.calls,m.calls[0]]).kosten.all.estimatedMicros,2190);
  assert.equal(analyze(m.calls.slice(1)).kosten.all.estimatedUsdPerSolved,null);
  assert.equal(analyze(m.calls,reviews,roots).kosten.all.estimatedUsdPerSolved,null);
  assert.equal(analyze(m.calls,[]).kosten.all.estimatedUsdPerSolved,null);
  assert.equal(analyze(m.calls,reviews.slice(1)).kosten.reviewed.estimatedUsdPerSolved,null);
  assert.equal(analyze(m.calls,[...reviews,{...reviews[0],id:"z",ergebnis:"fehlgeschlagen"}]).kosten.all.estimatedUsdPerSolved,null);
  const change=patch=>analyze([{...m.calls[0],...patch},...m.calls.slice(1)]).kosten.all;
  assert.equal(change({cacheLesen:null}).estimatedUsdPerSolved,null);
  assert.equal(change({model:"unpriced"}).estimatedUsdPerSolved,null);
  assert.equal(change({nachweis:{version:2,usage:{total_tokens:410}}}).estimatedMicros,2240);
  assert.equal(change({nachweis:{version:2}}).reportedUsdPerSolved,null);
  assert.equal(analyze([...m.calls,{...m.calls[0],ausgabe:101}]).kosten.all.estimatedUsdPerSolved,null);
  console.log("PASS solution costs, reviewed outcomes, retries, children, cache buckets, replay, incomplete evidence and discovery");
} finally {
  await rm(dir,{recursive:true,force:true});
}
