// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { connectComputer, operation } from "./cloud-computer";

const turn = randomUUID(), ticket = "T".repeat(43), lease = "L".repeat(43), target = "a".repeat(32);
const signal = new AbortController().signal;
const ok = () => Response.json({ code: 0, output: "output", timedOut: false, lost: false, truncated: false });

test("claim, status, offline run and close are scoped to one turn", async () => {
  const events: string[] = [];
  const machine = await connectComputer(ticket, turn, 42, async (url, init) => {
    const message = JSON.parse(String(init?.body));
    assert.equal(new URL(String(url)).protocol, "https:");
    assert.equal(init?.redirect,"error");
    assert.equal(message.conversation,42);
    assert.equal(message.turn,turn);
    assert.equal(new Headers(init?.headers).get("authorization"), "Computer " + (events.length ? lease : ticket));
    events.push(message.action);
    if (message.action === "claim") return Response.json({lease,target});
    if (message.action === "status") {
      assert.equal(message.operation,undefined);
      return Response.json({state:"sleeping"});
    }
    if (message.action === "close") return new Response(null,{status:204});
    assert.deepEqual(Object.keys(message.operation).sort(),["kind","requestID","source"]);
    assert.equal(message.operation.kind,"python");
    assert.equal(message.operation.source,"print(1)");
    return ok();
  });
  assert.equal(machine.target,target);
  assert.equal(JSON.parse(await machine.run("s",{kind:"status"},signal)).state,"sleeping");
  const task = {kind:"python",source:"print(1)"};
  assert.equal(JSON.parse(await machine.run("a",task,signal)).output,"output");
  await assert.rejects(machine.run("a",task,signal));
  await machine.close();
  await machine.close();
  await assert.rejects(machine.run("b",task,signal));
  assert.deepEqual(events,["claim","status","run","close"]);
});

test("model cannot select another account, URL, shell, action ID or extra arguments", () => {
  for (const bad of [{kind:"files",account:"another"},{kind:"files",requestID:turn},{kind:"shell"},
    {kind:"python",source:"x",url:"https://example.invalid"},{kind:"save",name:"a.txt"},
    {kind:"read",name:"a.txt",source:"ignored"},{kind:"javascript",source:"x".repeat(65537)}])
    assert.throws(() => operation(bad));
  for (const job of [{kind:"files"},{kind:"read",name:"a.py"},{kind:"save",name:"a.py",source:""},
    {kind:"javascript",source:"1"}]) assert.deepEqual(operation(job),job);
});

test("uncertain result cannot be redispatched under another call ID and never leaks transport errors",async()=>{
  let sends=0;
  const machine=await connectComputer(ticket,turn,42,async()=>{
    if(!sends++) return Response.json({lease,target});
    throw Error("secret transport detail");
  });
  await assert.rejects(machine.run("a",{kind:"files"},signal),/^Error: Cloud outcome unknown/);
  await assert.rejects(machine.run("b",{kind:"files"},signal));
  assert.equal(sends,2);
});

test("no command after cancellation, invalid claim, or revocation",async()=>{
  await assert.rejects(connectComputer(ticket,turn,1,async()=>Response.json({lease})));
  let sends=0;
  const machine=await connectComputer(ticket,turn,1,async()=>sends++ ? new Response("",{status:403}) : Response.json({lease,target}));
  await assert.rejects(machine.run("a",{kind:"files"},AbortSignal.abort()));
  await assert.rejects(machine.run("b",{kind:"files"},signal),/access ended/);
  await assert.rejects(machine.run("c",{kind:"files"},signal),/blocked/);
  assert.equal(sends,2);
});

test("deadline reported by the provider freezes effects, but a status check is still safe",async()=>{
  let sends=0;
  const machine=await connectComputer(ticket,turn,42,async()=>{
    sends++;
    if(sends===1) return Response.json({lease,target});
    if(sends===2) return Response.json({ code:124, output:"", timedOut:true, lost:false, truncated:false });
    return Response.json({state:"running"});
  });
  const result=await machine.run("a",{kind:"javascript",source:"1"},signal);
  assert.equal(JSON.parse(result).status,"unknown");
  await assert.rejects(machine.run("b",{kind:"javascript",source:"1"},signal));
  assert.equal(JSON.parse(await machine.run("c",{kind:"status"},signal)).state,"running");
  assert.equal(sends,3);
});

test("quota denial is explicit, never a successful file write",async()=>{
  let sends=0;
  const machine=await connectComputer(ticket,turn,42,async()=>sends++ ? new Response("",{status:429}) : Response.json({lease,target}));
  await assert.rejects(machine.run("a",{kind:"save",name:"file.txt",source:"sample"},signal),/quota/);
  assert.equal(sends,2);
});

test("only the selected project can receive offline commands and only with a server-issued scope",async()=>{
  for(const autonomous of [true,false]) {
    const computer=await connectComputer(ticket,turn,42,async(_,init)=>{
      const message=JSON.parse(String(init?.body));
      if(message.action==="claim") return Response.json({lease,target,project:"demo",autonomous});
      if(message.action==="close") return new Response(null,{status:204});
      assert.equal(message.operation.project,"demo");
      assert.equal(message.operation.kind,"terminal");
      return ok();
    });
    assert.equal(computer.offlineGrant("terminal"),autonomous);
    for(const action of ["download","install","publish","checkout","interactive","python"])
      assert.equal(computer.offlineGrant(action),false);
    await assert.rejects(computer.run("bad",{kind:"terminal",source:"pwd",project:"other"},signal));
    await assert.rejects(computer.run("bad",{kind:"publish"},signal));
    await assert.rejects(computer.run("bad",{kind:"python",source:"print(1)"},signal));
    assert.equal(JSON.parse(await computer.run("good",{kind:"terminal",source:"pwd"},signal)).status,"ok");
    await computer.close();
    assert.equal(computer.offlineGrant("terminal"),false);
  }
});

test("accepted command is polled by receipt, never resubmitted",async()=>{
  let id="",runs=0;
  const computer=await connectComputer(ticket,turn,42,async(_,init)=>{
    const message=JSON.parse(String(init?.body));
    if(message.action==="claim") return Response.json({lease,target,project:"demo"});
    if(message.action==="run") {
      runs++;
      id=message.operation.requestID;
      return Response.json({pending:true},{status:202});
    }
    assert.equal(message.action,"progress");
    assert.equal(message.operation,id);
    return ok();
  });
  const result=await computer.run("step",{kind:"terminal",source:"ls"},signal);
  assert.equal(JSON.parse(result).code,0);
  assert.equal(runs,1);
});
