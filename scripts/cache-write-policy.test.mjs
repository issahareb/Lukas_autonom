// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import test from "node:test";
import assert from "node:assert/strict";
import {WritePolicy} from "../lib/lukas-core/src/model/cache-write-policy.ts";
import {withCacheBoundaries,withoutCacheBoundaries} from "../lib/lukas-core/src/model/openai-cache.ts";
import {cacheWriteTarget} from "./cache-write-target.mjs";

const rates={fresh:100,read:5,write:125};
const cold={rein:10000,cacheRead:0,cacheWrite:9300,measured:true};
test("measured cold prefixes back off and recover on a normal request",()=>{
  const policy=new WritePolicy();
  const sequence=[];
  for(let i=0;i<11;i++){
    const plan=policy.plan();
    sequence.push(plan);
    policy.observe(plan,plan==="none"?{...cold,cacheWrite:0}:cold,i!==0,rates);
  }
  assert.deepEqual(sequence,["automatic","automatic","automatic","stable","stable",
    "automatic","automatic","none","none","none","none"]);
  assert.equal(policy.plan(),"automatic");
  policy.observe(policy.plan(),{...cold,cacheRead:9000,cacheWrite:1000},true,rates);
  policy.observe(policy.plan(),cold,true,rates);
  assert.equal(policy.plan(),"automatic");
});

test("incomplete receipts, cheap writes and profitable reads cannot trigger backoff",()=>{
  for(const [reading,price] of [
    [{...cold,measured:false},rates],[{...cold,cacheRead:undefined},rates],
    [{...cold,cacheWrite:undefined},rates],[{...cold,cacheRead:2000},rates],
    [cold,{...rates,write:100}],[cold,undefined],
    [{...cold,cacheRead:1800,cacheWrite:5500},rates],
  ]){
    const policy=new WritePolicy();
    for(let i=0;i<8;i++) policy.observe(policy.plan(),reading,true,price);
    assert.equal(policy.plan(),"automatic");
  }
});

test("write hints change no action, permission, content or ordering",()=>{
  const messages=[{role:"system",content:"instructions"},
    ...Array.from({length:25},(_,i)=>({role:"user",content:"question "+i})),
    {type:"function_call",name:"fetch_url",call_id:"a",arguments:"{}"},
    {type:"function_call_output",call_id:"a",output:"fresh"}];
  const normal=withCacheBoundaries(messages,true);
  const stable=withCacheBoundaries(messages,true,false,false,"stable");
  assert.deepEqual(stable.input,normal.input);
  assert.equal(stable.mode,"explicit");
  assert.ok(JSON.stringify(stable.input).split("prompt_cache_breakpoint").length<=4);
  const bare=withCacheBoundaries(messages,true,false,false,"none");
  assert.deepEqual(bare.input,messages);
  assert.equal(bare.mode,"explicit");
  assert.deepEqual(withoutCacheBoundaries({input:stable.input}).input,
    withoutCacheBoundaries({input:normal.input}).input);
});

test("35 cents includes fees and hosting once and requires full paired evidence",()=>{
  const row={reviewed:true,solved:true,synthetic:false,permissionViolations:0,metered:true};
  const day={days:31,usdPerEur:1,completeAccountDay:true,additionalHostingEurPerMonth:0.31,
    additionalDailyMicros:80000,pairs:[{before:row,after:row}]};
  const summary={before:{costMicros:1700000,cacheWriteMicros:1500000},
    after:{costMicros:250000,cacheWriteMicros:45000}};
  const result=cacheWriteTarget(day,summary,true);
  assert.equal(result.netDeltaMicros,1450000);
  assert.equal(result.otherDeltaMicros,-5000);
  assert.equal(result.day.atTarget,true);
  assert.equal(cacheWriteTarget({...day,additionalDailyMicros:90000},summary,true).day.atTarget,true);
  assert.equal(cacheWriteTarget({...day,additionalDailyMicros:90001},summary,true).day.atTarget,false);
  assert.equal(cacheWriteTarget({...day,additionalDailyMicros:100000},summary,true).day.atTarget,false);
  assert.equal(cacheWriteTarget({...day,additionalDailyMicros:undefined},summary,true).day,null);
  assert.equal(cacheWriteTarget({...day,completeAccountDay:false},summary,true).day,null);
  assert.equal(cacheWriteTarget(day,summary,false).day.atTarget,null);
  assert.throws(()=>cacheWriteTarget({...day,additionalDailyMicros:-1},summary,true));
});
