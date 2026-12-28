// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Network access is replaced before loading any connectors. Credentials are fixtures.
import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";

const entry = {name:"Catalog", url:"https://catalog.invalid/mcp", tool:"find", argument:"term"};
const secret = "artificial-test-only";
const disabled = process.argv.includes("--local");
process.env.ENTERPRISE_PLUGIN_KEY = randomBytes(32).toString("hex");
process.env.ENTERPRISE_ENABLED_PLUGINS = disabled ? "none" : "mcp,project,mail,meeting";
process.env.ENTERPRISE_MCP_SERVERS = JSON.stringify([entry]);
const actor = {id:"owner",role:"owner",active:true,agents:["mcp","project","mail","meeting","knowledge"]};
const request = {user:actor,agent:"mcp",tool:"search_mcp",query:"stock"};
const project = {ENTERPRISE_CLICKUP_TOKEN:secret,ENTERPRISE_CLICKUP_LIST_IDS:"1,2"};
const graph = {ENTERPRISE_GRAPH_CLIENT:"1".repeat(8)+"-1111-1111-1111-"+"1".repeat(12),
  ENTERPRISE_GRAPH_TENANT:"00000000-0000-0000-0000-000000000001",
  ENTERPRISE_GRAPH_SECRET:secret,ENTERPRISE_GRAPH_MAILBOX:"00000000-0000-0000-0000-000000000002"};
const def = () => ({name:"find", description:"Catalog read", annotations:{readOnlyHint:true},
  inputSchema:{type:"object",properties:{term:{type:"string"}},required:["term"],additionalProperties:false}});
let calls, listing, revoked, invalidateAfter;
function clear() {
  calls = [];
  listing = () => ({tools:[def()]});
  revoked = false;
  invalidateAfter = null;
}
async function authorize() {if (revoked) throw Error("Access revoked"); return true;}
function record(method) {
  calls.push(method);
  if (method === invalidateAfter) revoked = true;
}
clear();
globalThis.fetch = async (target,init={}) => {
  const url = new URL(target);
  assert.equal(init.redirect,"error");
  if (url.hostname === "api.clickup.com") {
    record("projects");
    return Response.json({tasks:[{id:"1",name:"stock"}]});
  }
  if (url.hostname === "login.microsoftonline.com") {
    record("token");
    return Response.json({access_token:"test-only"});
  }
  if (url.hostname === "graph.microsoft.com") {
    record("mail");
    return Response.json({value:[]});
  }
  if (url.hostname === "api.fathom.ai") {
    record("meetings");
    return Response.json({items:[{recording_id:1, title:"stock"}]});
  }
  record("http:" + url.hostname);
  assert.equal(url.href,entry.url);
  assert.equal(new Headers(init.headers).get("authorization"),"Bearer "+secret);
  if (init.method === "GET") return new Response(null,{status:405});
  const body = JSON.parse(init.body);
  record(body.method);
  if (body.method === "notifications/initialized") return new Response(null,{status:202});
  let result;
  if (body.method === "initialize") {
    result = {protocolVersion:body.params.protocolVersion, capabilities:{tools:{}},serverInfo:{name:"QA",version:"1"}};
  } else if (body.method === "tools/list") {
    result = listing(body.params?.cursor);
  } else if (body.method === "tools/call") {
    assert.deepEqual(body.params,{name:"find",arguments:{term:"stock"}});
    result = {content:[{type:"text",text:"inventory"}]};
  } else throw Error("Unexpected request");
  return Response.json({jsonrpc:"2.0",id:body.id,result});
};
const {available,searchMcp} = await import("./mcp.mjs");
const {executeSource,probeSource} = await import("./sources.mjs");
const {normalize,verify,pluginStore,seal} = await import("./plugins.mjs");
const {KINDS} = await import("./actions.mjs");
const connect = async () => {
  const data = normalize("mcp",{name:entry.name,secret});
  await verify("mcp",data,authorize);
  return data;
};
const source = (agent,tool,config) => executeSource({user:actor,agent,tool,config,query:"stock",authorize});
const count = name => calls.filter(c=>c===name).length;
const changed = async (endpoints,k) => {
  process.env.ENTERPRISE_MCP_SERVERS = typeof endpoints === "string" ? endpoints : JSON.stringify(endpoints);
  try {return await import("./mcp.mjs?variant="+k);}
  finally {process.env.ENTERPRISE_MCP_SERVERS = JSON.stringify([entry]);}
};

if (!disabled) {
  await test("sensitive values never reach remote search or task creation",async()=>{
    clear();
    const config = await connect();
    clear();
    const query = "Bearer " + "synthetic".repeat(4);
    await assert.rejects(searchMcp(config,query,authorize), /Transfer blocked/);
    await assert.rejects(executeSource({...request, agent:"mail",tool:"search_mail",query,authorize}), /Transfer blocked/);
    await assert.rejects(KINDS.clickup_task.execute({list_id:"1",name:"Draft",description:query},project), /Transfer blocked/);
    assert.deepEqual(calls,[]);
  });
  await test("the registration and the live read contract bind every query",async()=>{
    clear();
    assert.deepEqual(available,["Catalog"]);
    const config = await connect();
    assert.equal(count("tools/call"),0);
    const value = await executeSource({...request,config,authorize});
    assert.equal(value.records[0].body,"inventory");
    assert.equal(count("tools/call"),1);
    assert.equal(config.contract?.version,1);
    assert.ok(!JSON.stringify(config.contract).includes(secret));
    assert.ok(!JSON.stringify(value).includes(secret));
  });
  await test("a reused label cannot forward the saved key after a route change",async()=>{
    clear();
    const config = await connect();
    for (const [j,change] of [{url:"https://new.invalid/mcp"},{url:entry.url+"/v2"},
                                {tool:"other"},{argument:"another"}].entries()) {
      const variant = await changed([{...entry,...change}],"moved"+j);
      clear();
      await assert.rejects(variant.searchMcp(config,"stock",authorize));
      assert.deepEqual(calls,[]);
    }
  });
  await test("unbound stored credentials must be reconnected before any HTTP request",async()=>{
    clear();
    const legacy = {key:secret,name:entry.name};
    await assert.rejects(searchMcp(legacy,"stock",authorize));
    assert.deepEqual(calls,[]);
    const locked = seal(legacy,actor.id+"/mcp");
    const store = pluginStore(async()=>({rows:[{kind:"mcp",secret:locked}]}));
    await assert.rejects(store.config(actor.id,"mcp"));
    const view = (await store.view(actor)).mcp;
    assert.equal(view.configured,false);
    assert.equal(view.local,false);
    assert.equal(JSON.stringify(view).includes(locked),false);
  });
  await test("a rotated registration or tool schema blocks calls, including a duplicate on page two",async()=>{
    clear();
    const config = await connect();
    for (const invalid of [
      () => ({tools:[{...def(),description:"changed"}]}),
      () => ({tools:[{...def(),annotations:{readOnlyHint:true,destructiveHint:true}}]}),
      () => ({tools:[{...def(),inputSchema:{...def().inputSchema,required:["extra"]}}]}),
      () => ({tools:[def(),def()]}),
      cursor => ({tools:[def()],...(!cursor?{nextCursor:"second"}:{})}),
      () => ({tools:[def()],nextCursor:"repeated"}),
    ]) {
      clear(); listing=invalid;
      await assert.rejects(executeSource({...request,config,authorize}));
      assert.equal(count("tools/call"),0);
      assert.ok(count("tools/list")<=10);
    }
  });
  await test("find one allowed tool on a later page",async()=>{
    clear();
    listing = cursor => cursor ? {tools:[def()]} : {tools:[{...def(),name:"unrelated"}],nextCursor:"second"};
    const config = await connect();
    assert.equal((await searchMcp(config,"stock",authorize)).records.length,1);
    assert.equal(count("tools/call"),1);
  });
  await test("malformed registrations and ambiguous labels are not available",async()=>{
    const bad = [[entry,entry],[entry,{...entry,name:"CATALOG"}],[{...entry,url:"http://bad.invalid"}],
      [{...entry,version:2}],[{...entry,scope:"write"}],[{...entry,url:entry.url+"?key=fixture"}],
      [{...entry,argument:"constructor"}],[{...entry,tool:"next/tool"}],null,"{"];
    for (const [i,raw] of bad.entries()) assert.deepEqual((await changed(raw,"invalid"+i)).available,[]);
    assert.deepEqual((await changed([{...entry,version:1}],"valid")).available,["Catalog"]);
  });
  await test("revocation cuts off query and subsequent pages",async()=>{
    clear();
    const config = await connect();
    clear(); invalidateAfter="tools/list";
    await assert.rejects(executeSource({...request,config,authorize}));
    assert.equal(count("tools/call"),0);
    clear(); invalidateAfter="projects";
    await assert.rejects(source("project","search_projects",project));
    assert.equal(count("projects"),1);
    clear(); invalidateAfter="token";
    await assert.rejects(source("mail","search_mail",graph));
    assert.equal(count("mail"),0);
    clear(); revoked=true;
    await assert.rejects(source("project","search_projects",project));
    assert.deepEqual(calls,[]);
  });
  await test("revocation after the last remote read also discards its result",async()=>{
    clear(); invalidateAfter="meetings";
    await assert.rejects(source("meeting","search_meetings",{
      ENTERPRISE_FATHOM_KEY:secret,ENTERPRISE_FATHOM_MEETING_IDS:"1"}));
    assert.equal(count("meetings"),1);
  });
} else {
  await test("disabled plugins reject direct calls, probes and writes before any network request",async()=>{
    clear();
    const shouldBlock = [
      () => source("project","search_projects",project),
      () => source("mail","search_mail",graph),
      () => probeSource("project",project),
      () => verify("project",project,authorize),
      () => searchMcp({name:entry.name,key:secret},"stock",authorize),
      () => KINDS.clickup_task.execute({list_id:"1",name:"Synthetic"},project,globalThis.fetch)
    ];
    for (const action of shouldBlock) await assert.rejects(action());
    assert.deepEqual(calls,[]);
  });
}
