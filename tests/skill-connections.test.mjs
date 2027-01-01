// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Synthetic transports only. No account, model, database or machine.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SkillConnections, parseMcpCall } from "../services/cloud/src/skill-connections.ts";
import { exchange, provision } from "../services/cloud/src/skill-stdio.ts";
import { skillRecipe } from "../lib/lukas-core/src/agent/skill-mcp.ts";

const remote={id:"atlas",url:"https://docs.invalid/mcp",read:["get_info","delete_item"]};
const local={id:"paper",source:"pip",pkg:"example-mcp==1.0.0",bin:"example",read:["search"]};
const input=(server="atlas",name="get_info",data={})=>({server,name,arguments_json:JSON.stringify(data)});

function fixture(t) {
  const keys=["LUKAS_SKILL_MCP","LUKAS_ISOLATED_WORKSPACE","LUKAS_MCP_ACCESS"];
  const before=keys.map(k=>process.env[k]);
  t.after(()=>keys.forEach((k,i)=>{if(before[i]===undefined)delete process.env[k];else process.env[k]=before[i];}));
  process.env.LUKAS_SKILL_MCP=JSON.stringify([remote,local]);
  process.env.LUKAS_MCP_ACCESS="standard";
  delete process.env.LUKAS_ISOLATED_WORKSPACE;
  const controller=new AbortController();
  const state={controller,allowed:true,approve:false,asks:[],calls:0,opens:0,cost:0,changed:false,local:0};
  const http=async (recipe,signal,allowed,work)=>{
    assert.deepEqual(recipe,remote);
    assert.equal(await allowed(),true);
    state.opens++;
    const tools=remote.read.map(name=>({name,readOnly:true,inputSchema:{type:"object",title:state.changed?"changed":"v1"}}));
    return work(tools,{async callTool(){state.calls++;return {content:[{type:"text",text:"OK"}]};}},signal);
  };
  const sandbox={externalSkillData(){},async skillProcess(recipe,signal,allowed,call){
    assert.deepEqual(recipe,local);
    assert.equal(await allowed(),true);
    state.local++;
    if (call) {
      assert.equal(call.definition,"a".repeat(64));
      return {micros:4,value:{text:"found"}};
    }
    return {micros:2,value:{tools:[{name:"search",inputSchema:{type:"object"},definition:"a".repeat(64)}]}};
  }};
  state.build=()=>new SkillConnections(sandbox,controller.signal,async()=>state.allowed,async detail=>{
    state.asks.push(detail);return state.approve;
  },amount=>{state.cost+=amount;},http);
  state.session=state.build();
  return state;
}

test("inspection and unknown targets do not provision anything",async t=>{
  const f=fixture(t);
  const a=await f.session.open(["paper","atlas","unknown"],true,true);
  assert.deepEqual(a.map(s=>s.state),["configured_unverified","configured_unverified","trusted_registration_required"]);
  assert.equal((await f.session.open(["paper"],false,false))[0].state,"computer_unavailable");
  assert.equal(f.local+f.opens,0);
  assert.equal((await f.session.call(input())).ok,false);
});

test("deduplicate setup, keep sessions separate and never infer grants from server annotations",async t=>{
  const f=fixture(t);
  const [report]=await f.session.open(["atlas","atlas"],false,false);
  assert.deepEqual(report.tools.map(t=>t.name),["get_info"]);
  assert.equal(f.opens,1);
  assert.equal((await f.build().call(input())).ok,false);
  assert.equal((await f.session.call(input("atlas","delete_item"))).ok,false);
  assert.equal((await f.session.call(input())).ok,true);
  assert.equal(f.calls,1);
  assert.equal(f.asks.length,0);
  f.changed=true;
  assert.equal((await f.session.call(input())).ok,false);
  f.allowed=false;
  assert.equal((await f.session.call(input())).ok,false);
  assert.equal(f.calls,1);
});

test("remote payload is shown once, scoped and not replayed after refusal",async t=>{
  const f=fixture(t);
  await f.session.open(["atlas"],false,false);
  const req=input("atlas","get_info",{q:"test"});
  assert.equal((await f.session.call(req)).ok,false);
  f.approve=true;
  assert.equal((await f.session.call(req)).ok,false);
  assert.deepEqual(f.asks,['https://docs.invalid/mcp\nget_info\n{"q":"test"}']);
  assert.equal(f.calls,0);
  const fresh=f.build();
  await fresh.open(["atlas"],false,false);
  assert.equal((await fresh.call(req)).ok,true);
  assert.equal(f.calls,1);
  assert.equal(parseMcpCall(input("atlas","get_info",{token:"x"})),undefined);
  assert.equal(parseMcpCall({...req,url:"https://example.invalid"}),undefined);
});

test("local reads use pinned tools, no installation dialog and existing accounting",async t=>{
  const f=fixture(t);
  await f.session.open(["paper"],false,true);
  const query=input("paper","search",{q:"local-only"});
  assert.equal((await f.session.call(query)).ok,true);
  assert.equal(f.cost,6);
  assert.equal(f.asks.length,0);
  assert.deepEqual([...f.session.bindings],["mcp:paper","mcp__paper__search"]);
  const r=skillRecipe("paper");
  assert.match(provision(r),/--only-binary/);
  const {command,stdin}=exchange(r,{name:"search",args:{q:"local-only"},definition:"a".repeat(64)});
  assert.match(command,/unshare --net/);
  assert.doesNotMatch(command,/local-only/);
  assert.match(stdin.toString(),/local-only/);
  process.env.LUKAS_SKILL_MCP="[]";
  assert.equal((await f.session.call(query)).ok,false);
  assert.throws(()=>provision(r));
  assert.equal(f.local,2);
  f.controller.abort();
  await assert.rejects(f.session.open(["paper"],false,true));
});
