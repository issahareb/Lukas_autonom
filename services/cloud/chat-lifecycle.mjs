// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

// Standalone offline tests. All imports of infrastructure are intercepted before evaluation.
// node --experimental-transform-types services/cloud/chat-lifecycle.mjs
import {registerHooks} from "node:module";
import {test,after} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {compactChat,contextNote,repeated,stepMark} from "../../lib/lukas-core/src/agent/chat-checkpoint.ts";
import {beginChat,checkpoint,finishChat,confirmedStep} from "./src/chat-recovery.ts";
import {ActionBook} from "./src/action-book.ts";

const stub={
  "../locales/de":"export const libWorkProgressMessages={},loopMessages={}",
  "../locales/de.ts":"export const loopMessages={}",
  "../locales/en.ts":"export const loopMessages={}",
  "./attempt-key.ts":"export const attemptKey=JSON.stringify",
  "./workspace-safety":"export const protectWorkspaceText=s=>s,workspaceLogInput=JSON.stringify",
  "./workspace-evidence":"export const withWorkspaceEvidence=(_,fn)=>fn()",
  "./ai/model-router":"export const isTaskContinuation=()=>false",
  "./tool-result":"export const isFailure=()=>false",
  "./logger":"export const logger={warn(){}}",
  "./tool-selection":"export const isToolFreeTask=()=>false",
  "./tool-batch":"export const isParallelRead=name=>name==='web_search'",
  "./emergency-stop":"export const loadEmergencyStop=async()=>({aktiv:false})",
  "./emergency-stop-state":"export const autoStartBlocked=()=>globalThis.blocked",
  "./chat-work-state":"export const runningTurns=new Map()",
  "@workspace/db":"export const pool={query:(...args)=>globalThis.storage(...args)}",
  pg:"export default {Client:class{on(){} async connect(){} async end(){} async query(...args){return globalThis.journal(...args)}}}"
};
const hooks=registerHooks({resolve(s,ctx,next){
  if(Object.hasOwn(stub,s))return {shortCircuit:true,url:"data:text/javascript,"+encodeURIComponent(stub[s])};
  return next(s,ctx);
}});
const work=await import("../../artifacts/api-server/src/lib/work-progress.ts");
const {recoverChat}=await import("../../artifacts/api-server/src/lib/chat-recovery.ts");
const {AgentLoop}=await import("../../lib/lukas-core/src/agent/agent-loop.ts");
after(()=>hooks.deregister());
process.env.DATABASE_URL="offline";
process.env.LUKAS_WORK_PROGRESS="true";
delete process.env.LUKAS_ISOLATED_WORKSPACE;
test("normal chat keeps taking funded steps beyond elapsed and round thresholds",()=>{
  process.env.LUKAS_TASK_SECONDS="30";
  const old=Date.now;
  try{
    const chat=new AgentLoop("de",true),bounded=new AgentLoop("de");
    Date.now=()=>old()+6*3600000;
    for(let i=0;i<1000;i++)chat.nextRound();
    assert.equal(chat.canContinue(),true);
    assert.equal(bounded.canContinue(),false);
  }finally{Date.now=old}
});
test("compaction keeps original and corrections and never orphans tool output",()=>{
  const rows=[{role:"system",content:"rules"},{role:"user",content:"goal"}];
  for(let i=0;i<200;i++){
    rows.push({role:"assistant",tool_calls:[{id:i}]},{role:"tool",tool_call_id:i,content:"result"});
    if(i===2)rows.push({role:"user",content:"new restriction"});
  }
  compactChat(rows,{role:"system",content:"progress"});
  assert.ok(rows.length<30);
  assert.equal(rows[1].content,"goal");
  assert.equal(rows[2].content,"new restriction");
  rows.forEach((m,i)=>{if(m.role==="tool")assert.equal(m.tool_call_id,rows[i-1].tool_calls[0].id)});
  const sample=stepMark("read","hidden input","Bearer fake-token",true);
  assert.doesNotMatch(contextNote([sample]),/fake-token|hidden input/);
  assert.equal(repeated([sample,sample],sample),true);
  assert.equal(repeated([sample,sample],stepMark("read","hidden input","new result",true)),false);
});
test("cloud ownership, idempotency, bounded evidence and one final answer",async()=>{
  const t={account:randomUUID(),id:randomUUID(),holder:randomUUID(),conversation:22};
  let active=false,seen=false;
  const db={async query(sql,v){
    if(sql.includes("count(*)"))return {rows:[{n:0}]};
    if(sql.includes("chat_request_ids")){const ok=!seen;seen=true;return {rowCount:+ok}}
    if(sql.includes("INSERT INTO active_chats"))active=true;
    if(sql.includes("UPDATE active_chats")){
      assert.equal(JSON.parse(v[4]).length,12);
      return {rowCount:+(active && v[2]===t.holder)};
    }
    if(sql.includes("DELETE FROM active_chats")){
      const ok=active&&v[2]===t.holder;
      if(ok)active=false;
      return {rowCount:+ok,rows:ok?[{cancelled:false}]:[]};
    }
    return {rowCount:1};
  }};
  assert.ok(await beginChat(db,t,{language:"de",zone:"Europe/Berlin"},42,undefined,3));
  assert.ok(!await beginChat(db,t,{},43,undefined,3));
  const history=Array(80).fill(stepMark("read","x","ok",true));
  await checkpoint(db,t,null,history);
  await assert.rejects(checkpoint(db,{...t,holder:randomUUID()},null,history));
  assert.ok(await finishChat(db,t));
  assert.equal(await finishChat(db,t),undefined);
});
test("a completed cloud action is not repeated under a different model call ID",async()=>{
  const book=new ActionBook({query:async(sql,v)=>{
    assert.match(sql,/question_id/);assert.equal(v[2],55);return {rowCount:1};
  }},"account",42,async()=>true,55,true);
  let dispatches=0;
  const result=await book.perform("send",{to:"test"},async()=>{dispatches++;});
  assert.equal(dispatches,0);assert.equal(result.ok,false);
});
test("personal recovery reconciles a committed effect and blocks duplicate dispatch",async()=>{
  const lease={recover:true,verify:async()=>{}};
  const action={werkzeug:"mail",eingabe:"{}",id:"old",status:"started",link:{id:5,tool:"mail",conversation:3,fingerprint:"abc"}};
  let verified=true;
  globalThis.journal=async(sql)=>{
    if(sql.includes("try_advisory"))return {rows:[{ok:true}]};
    if(sql.includes("SELECT auftrag"))return {rows:[{auftrag:"work",status:"running",schritte:[structuredClone(action)]}]};
    if(sql.includes("FROM lukas_aktionen"))return {rows:verified?[{id:5,werkzeug:"mail",fingerabdruck:"abc",unterhaltung:3,status:"erfolgreich",ergebnis:"sent"}]:[]};
    return {rows:[]};
  };
  await work.withWorkProgress("conversation:3","work",async()=>{
    assert.match(work.workProgressContext(),/sent/);
    const call={id:"new",name:"mail",arguments:"{}"};
    await work.planWorkBatch([call]);
    await assert.rejects(work.startWorkStep(call),/Previously executed/);
  },lease);
  verified=false;
  await assert.rejects(work.withWorkProgress("conversation:3","work",async()=>assert.fail("unknown effect retried"),lease),/Verify/);
});
test("personal restart claims once and respects stop, restricted access and emergency stop",async()=>{
  for(const [cancelled,restricted,blocked,expected] of [[false,false,false,1],[true,false,false,0],[false,true,false,0],[false,false,true,0]]){
    globalThis.blocked=blocked;
    let available=true,n=0;
    globalThis.storage=async sql=>{
      if(!sql.includes("SKIP LOCKED")||!available)return {rows:[]};
      available=false;
      return {rows:[{conversation_id:1,holder:"test",options:{restricted},cancelled}]};
    };
    await Promise.all([recoverChat(async()=>{n++}),recoverChat(async()=>{n++})]);
    assert.equal(n,expected);
  }
});

test("an interrupted cloud write needs a receipt for its exact account, conversation, question and lease",async()=>{
  const r={account_id:randomUUID(),conversation_id:8,question_id:20,effect_id:3,holder:randomUUID(),pending:"save_memory"};
  const db={query:async(sql,v)=>{
    assert.match(sql,/a.state='done'/);
    assert.deepEqual(v,[r.account_id,8,20,3,r.holder,"save_memory"]);
    return {rowCount:1};
  }};
  assert.equal(await confirmedStep(db,r),true);
  assert.equal(await confirmedStep(db,{...r,effect_id:null}),false);
  assert.equal(await confirmedStep(db,{...r,pending:"file-handover"}),false);
  assert.equal(await confirmedStep({query:async()=>({rowCount:0})},r),false);
});
