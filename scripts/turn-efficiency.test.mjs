// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// node --experimental-strip-types --test scripts/turn-efficiency.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {analysisCache} from "../lib/lukas-core/src/model/reusable-analysis.ts";
import {ReadStrategy} from "../lib/lukas-core/src/model/read-strategy.ts";
import {preferred} from "../lib/lukas-core/src/model/reviewed-routing.ts";
import {limits,distributeIdle,sharedRoom} from "../services/cloud/src/pool-policy.ts";
import {meteredMicros,summarizeLedger} from "../services/cloud/src/cost-ledger.ts";
import {reviewedRoutes} from "./reviewed-routes.mjs";

test("reuse only identical authorized input, clone and expire",()=>{
  const analyze=analysisCache(2,10);
  let work=0;
  const read=(owner,data,time)=>analyze(owner,data,()=>[++work],time);
  read("one","file",0).push(50);
  assert.deepEqual(read("one","file",9),[1]);
  assert.deepEqual(read("two","file",9),[2]);
  assert.deepEqual(read("one","file",10),[3]);
  assert.deepEqual(read("one","changed",10),[4]);
  assert.deepEqual(read("two","file",11),[5]);
  read("","file",12);read("","file",12);
  assert.equal(work,7);
});
test("alternate sources, new evidence, effects and a new instruction",()=>{
  const loop=new ReadStrategy();
  const ask=(q,t,name="web_search")=>loop.observe([{name,arguments:q}],[t],[false]);
  assert.equal(ask("A","X").length,0);
  assert.equal(ask("B","Y").length,0);
  assert.equal(ask("A","X").length,1);
  ask("B","Y");
  assert.equal(loop.stalled,true);
  assert.equal(ask("A","Z").length,0);
  assert.equal(loop.stalled,false);
  ask("A","Z","email_send");
  assert.equal(ask("A","Z").length,0);
  loop.reset();
  assert.equal(ask("A","Z").length,0);
});
test("reviewed alternatives only, no silent fallback to an unrelated model",()=>{
  const now=4e12;
  const routes=["a","b"].map(model=>({model,provider:"openai",profile:"code"}));
  const row={measuredAt:now,profile:"code",task:"code",singleModel:true,reviewed:true,
    metered:true,synthetic:false,solved:true,accuracy:1,completeness:1,autonomy:1,
    permissionViolations:0,lostContext:0,questions:0,costBasis:"billed"};
  const pairs=Array.from({length:30},(_,i)=>({
    before:{...row,fixture:String(i),model:"openai:a",costMicros:100},
    after:{...row,fixture:String(i),model:"openai:b",costMicros:80}}));
  const pick=(data,same=true)=>preferred(routes,"code",()=>same,JSON.stringify(data),now)[0].model;
  const valid=reviewedRoutes(pairs,now);
  assert.equal(pick(valid),"b");
  assert.equal(pick(valid,false),"a");
  assert.equal(pick(reviewedRoutes(pairs.slice(1),now)),"a");
  assert.equal(pick([{...valid[0],measuredAt:now-31*86400000}]),"a");
  assert.equal(pick([{...valid[0],targetMicros:3000}]),"a");
  assert.equal(pick([{...valid[0],targetSolved:29}]),"a");
  assert.equal(pick([...valid,...valid]),"a");
  pairs[0].after.accuracy=0.9;
  assert.equal(pick(reviewedRoutes(pairs,now)),"a");
  pairs[0].after.synthetic=true;
  assert.throws(()=>reviewedRoutes(pairs,now));
});
test("idle budget never spends the buffer or another protected balance",()=>{
  const base={room:100_000,extra:0};
  const row={customers:10,own:8e6,member:true,progress:0.9,kept:9*54e5,
    floor_amount:54e5,peers:1,shared:26e5,risk:0,exits:0,debt:0};
  const c=limits(10,0,1,0,row.own);
  assert.equal(c.ordinary,72e6);
  assert.equal(c.protectedShare,54e5);
  const expanded=distributeIdle(c,base,row);
  assert.ok(expanded.extra>0 && expanded.room>base.room);
  assert.ok(expanded.room<=c.remaining-row.kept);
  for (const patch of [{member:false},{progress:.4},{risk:1},{exits:1},{debt:1},
    {customers:1},{kept:c.remaining},{own:c.base-1}])
    assert.deepEqual(distributeIdle(c,base,{...row,...patch}),base);
  assert.equal(sharedRoom(10e6,8e6,54e5,64e6,486e5,2,26e5),64e5);
  for(const customers of [1,10,100,1000,10000]){
    const budget=limits(customers,0,1,0,8e6);
    const kept=(customers-1)*budget.protectedShare;
    const available=Math.max(0,budget.remaining-kept);
    const cap=distributeIdle(budget,{room:0,extra:0},{...row,customers,kept});
    assert.ok(cap.room<=available);
    assert.ok(cap.room<=Math.max(0,3*budget.base-row.own));
  }
});
test("external meter, media, reservations and subset accounting",()=>{
  assert.equal(meteredMicros(61,4000,60),4067);
  assert.throws(()=>meteredMicros(-1,1,1));
  assert.throws(()=>meteredMicros(1,1,0));
  const rows=["speech-input","live-audio","computer","video","video-traffic"].map((activity,i)=>({
    activity,background:i===2,booked:i<3?1:0,estimated:i===3?1:0,pending:i===4?1:0,boundMicros:"1000000"}));
  const ledger=summarizeLedger(rows,1);
  assert.equal(ledger.boundEUR,5);
  assert.equal(ledger.backgroundSubsetMicros,"1000000");
  assert.deepEqual([ledger.booked,ledger.estimated,ledger.held],[3,1,1]);
  assert.ok(ledger.noEntries.includes("telephony"));
  assert.equal(summarizeLedger([]).boundEUR,null);
});
