// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import {openSync,closeSync,fsyncSync,writeSync,readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {performance} from "node:perf_hooks";
import {modelId,asCompletion,toResponses,verifyUsage,ceilingMicroUsd,ticksPerMicroUsd} from "./responses.mjs";
import {portfolio} from "./portfolio.mjs";
import {decisionQuestion,decisionSystem,collectLinkedEvidence} from "@workspace/lukas-core/agent/linked-decision";
import {toolArguments} from "@workspace/lukas-core/agent/strict-json";

const paid=process.argv[3]==="--allow-paid";
const model=paid?modelId:"fixture";
const key=paid?process.env.XAI_API_KEY:null;
delete process.env.XAI_API_KEY;
const budget=paid?Number(process.env.GROK_BUDGET_MICROUSD):0;
const ceiling=paid?ceilingMicroUsd:0;
const output=1024;
const base="https://api.grok.com/v1";
const soft=paid?budget-20_350_000:Infinity; // Leave about USD 0.35 of the suggested USD 5 balance unused.
if(paid&&(!key||!Number.isSafeInteger(budget)||soft<=0||budget>25_000_000))throw Error("Invalid remaining allowance");
const db=new URL(process.env.DATABASE_URL);
if(!db.searchParams.get("host")?.startsWith("/tmp/paw-pg-")) throw Error("Isolated database required");
Object.assign(process.env,{
  LUKAS_LOCAL_BASE_URL:base,LUKAS_MODEL_GENERAL:"local:"+model,LUKAS_MODEL_FALLBACK_GENERAL:"local:"+model,
  LUKAS_MAX_OUTPUT_TOKENS:String(output),LUKAS_MAX_TOOL_ROUNDS:"3",LUKAS_MAX_OUTPUT_TOKENS_NACHSCHLAG:"0",
  LUKAS_CROSS_PROVIDER:"false",LUKAS_ROUTE_POLICY:JSON.stringify({"*":[["local:"+model,base]]})
});
const tools=[
  ["read_case","Lies den Fall mit seiner Fall-ID. Das Feld reference liefert die gültige Referenz-ID."],
  ["recall","Lies die aktuelle Referenz mit ihrer Referenz-ID aus dem Gedächtnis. Erst nach read_case verfügbar."],
].map(([name,description])=>({type:"function",function:{name,description,parameters:{type:"object",properties:{id:{type:"string"}},required:["id"],additionalProperties:false}}}));
const A="direct",B="lukas",C="prepared";
const orders=[[A,B,C],[C,B,A],[B,C,A],[A,C,B],[C,A,B],[B,A,C]];
if(process.env.GROK_REVERSE_PAIR==="1")for(const order of orders)order.reverse();
const sha=x=>createHash("sha256").update(x).digest("hex");
const out=openSync(process.argv[2],"wx",0o600);
function record(e){writeSync(out,JSON.stringify(e)+"\n");fsyncSync(out);}
const hashes=Object.fromEntries(["portfolio.mjs","answers.json","study.mjs","sources.mjs","responses.mjs","PROTOCOL.md","../../src/lib/linked-decision.ts","../../../../lib/lukas-core/src/agent/linked-decision.ts"].map(f=>[f,sha(readFileSync(new URL(f,import.meta.url)))]));
// The only use of the answer file is the preflight checksum above.
record({event:"protocol",paid,model,orders,hashes,budget,soft:paid?soft:null,ceiling,output,limit:3,system:decisionSystem,tools});
const transport=globalThis.fetch;
let row,spent=0,fatal=false,task;
const history=new Map();
function stop(reason){
  if(!fatal)record({event:"stopped",reason,id:row?.id,arm:row?.arm,spent});
  fatal=true;
  throw Error("Controller stopped: "+reason);
}
function fake(payload){
  const n=payload.input.filter(x=>x.type==="function_call_output").length;
  const read=row.arm===A&&n<2;
  const result=read?{type:"function_call",name:n?"recall":"read_case",arguments:JSON.stringify({id:n?task.ref:task.id}),call_id:"q"+n}:
    {type:"message",content:[{type:"output_text",text:JSON.stringify({answer:null,sources:[task.id,task.ref]})}]};
  return {model,status:"completed",output:[result],usage:{input_tokens:0,total_tokens:0}};
}
async function request(body,signal){
  if(fatal||!row||body.model!==model||body.max_tokens!==output||body.stream!==false||!Array.isArray(body.messages)||
    JSON.stringify(body.tools??[])!==JSON.stringify(row.arm===A?tools:[]))stop("request mismatch");
  if(row.calls>=3)throw Error("Request limit");
  signal.throwIfAborted();
  const payload=toResponses(body,history);
  if(payload.input[0]?.content!==decisionSystem||payload.input[0].role!=="system"||payload.input[1].role!=="user")stop("unexpected system message");
  if(!row.calls)row.firstHash=sha(JSON.stringify(payload));
  row.calls++;
  let data;
  if(!paid)data=fake(payload);
  else{
    if(spent+ceiling>budget||spent>=soft)stop("limit");
    spent+=ceiling;
    const tags={id:row.id,arm:row.arm,call:row.calls};
    record({event:"reserve",...tags,ceiling,spent});
    try{
      const response=await transport(base+"/responses",{method:"POST",redirect:"error",headers:{"Content-Type":"application/json",Authorization:"Bearer "+key},body:JSON.stringify(payload),signal});
      if(!response.ok)stop("HTTP "+response.status);
      data=await response.json();
      const ticks=verifyUsage(data,model);
      const charge=Math.ceil(ticks/ticksPerMicroUsd);
      const u=data.usage;
      spent-=ceiling-charge;
      row.chargedMicroUsd+=charge;
      row.input+=u.input_tokens;
      row.output+=u.total_tokens-u.input_tokens;
      record({event:"usage",...tags,model:data.model,usage:u,ticks,charge,spent});
    }catch{stop("missing or ambiguous receipt");}
  }
  const completion=asCompletion(data,history);
  const msg=completion.choices[0].message;
  if(!msg.tool_calls?.length)row.outputs.push(msg.content.slice(0,3000));
  return completion;
}
globalThis.fetch=async (target,init)=>{
  if(String(target)!==base+"/chat/completions"||init?.method!=="POST"||row?.arm!==B)stop("unexpected transport");
  return Response.json(await request(JSON.parse(init.body),init.signal));
};
const {runLinkedDecision}=await import("../../src/lib/linked-decision.ts");
const {initialise,sources}=await import("./sources.mjs");
const {pool}=await import("@workspace/db");
const {verbrauchLeeren}=await import("@workspace/lukas-core/verbrauch/quelle");

async function direct(order,prepared){
  const {caseId,question,output:type,signal}=order;
  const prompt=prepared?(await collectLinkedEvidence(order)).prompt:decisionQuestion(caseId,question,type)+
   "\nLies erst den Fall mit read_case und danach seine Referenz mit recall. Danach gib die Antwort. Maximal drei Modellaufrufe.";
  const messages=[{role:"system",content:decisionSystem},{role:"user",content:prompt}];
  for(let turn=0;turn<3;turn++){
    const completion=await request({model,messages,tools:prepared?[]:tools,max_tokens:output,stream:false},signal);
    const msg=completion.choices[0].message;
    if(!msg.tool_calls?.length)return msg.content;
    if(prepared||msg.tool_calls.length>6)throw Error("Invalid tool request");
    messages.push(msg);
    for(const tc of msg.tool_calls){
      const fn=tc.function;
      const args=toolArguments(fn.arguments);
      let content="Ungültiger Zugriff. Verwende nur die freigegebenen IDs in der vorgesehenen Reihenfolge.";
      if(args&&Object.keys(args).length===1&&typeof args.id==="string"){
        if(fn.name==="read_case"&&args.id===task.id){
          const {id,body,reference}=await order.readCase(args.id,signal);
          content=JSON.stringify({id,body,reference});
        }else if(fn.name==="recall"&&args.id===task.ref&&row.reads.includes(task.id)){
          const {id,body}=await order.readReference(args.id,signal);
          content=JSON.stringify({id,body});
        }
      }
      messages.push({role:"tool",tool_call_id:tc.id,content});
    }
  }
  return "";
}

let done=0;
try {
  assert.equal(portfolio.length,100);
  await initialise();
  for(const [index,t] of portfolio.entries()){
    if(spent>=soft)break;
    task=t;
    const first=[];
    for(const arm of orders[index%orders.length]){
      history.clear();
      row={id:t.id,arm,reads:[],calls:0,input:paid?0:null,output:paid?0:null,chargedMicroUsd:paid?0:null,outputs:[]};
      const order={...sources(t,row.reads),signal:AbortSignal.timeout(90000)};
      const start=performance.now();
      try{
        const answer=arm===B?JSON.stringify(await runLinkedDecision(order,true)):await direct(order,arm===C);
        row.answer=answer.slice(0,3000);
      }catch{row.error="workflow failed";}
      row.ms=Math.round(performance.now()-start);
      record({event:"result",...row});
      if(fatal)throw Error("Study stopped. Reconcile remaining reservations.");
      if(!paid){
        assert.ok(!row.error&&row.answer===JSON.stringify({answer:null,sources:[t.id,t.ref]}),t.key+" "+arm);
        assert.deepEqual(row.reads,[t.id,t.ref]);
        assert.equal(row.calls,arm===A?3:1);
      }
      if(arm!==A)first.push(row.firstHash);
      row=null;
    }
    if(first[0]!==first[1])stop("preloaded inputs differ");
    done++;
    if(done%10===0)console.log(JSON.stringify({done,spent}));
  }
  record({event:"summary",done,spent,complete:done===portfolio.length});
}finally{
  closeSync(out);
  await verbrauchLeeren();
  await pool.end();
}
