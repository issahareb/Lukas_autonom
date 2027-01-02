// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { validBatch, measuredRoute, finishTurn, type RoutingSample } from "./journey";
import type { Db } from "./db";

const event={kind:"open",screen:"home",ms:0};
const tap={kind:"tap",screen:"chat",ms:10,x:11,y:23};
const frame={kind:"layout",screen:"home",ms:30,boxes:[[0,0,0,100,100]]};
test("analytics consent cannot accept replay data",()=>{
  assert.equal(validBatch([event],false,0),true);
  for (const e of [tap,frame]) {
    assert.equal(validBatch([e],false,0),false);
    assert.equal(validBatch([e],true,0),true);
    for(const screen of ["private","web","settings","setup","voice"])
      assert.equal(validBatch([{...e,screen}],true,0),false);
  }
  for(const sample of [{...event,text:"secret"},{...event,x:2},{...event,kind:"secret"},
    {...event,screen:"secret"},{...event,ms:0.1},{...event,boxes:[]},{...tap,x:12},
    {...tap,y:24},{...tap,x:-1},{...tap,y:null},{...tap,boxes:[]},
    {...frame,boxes:[[6,0,0,1,1]]},{...frame,boxes:[[0,0,20,1,90]]},
    {...frame,boxes:[["name",0,0,1,1]]},{...frame,boxes:[[0,1,1,0,4]]},
    {...frame,boxes:Array(17).fill([0,1,1,1,1])}])
    assert.equal(validBatch([sample],true,0),false);
});
test("ordered, bounded event batches and terminal states",()=>{
  assert.ok(validBatch([event,tap,frame,{...event,ms:30,kind:"end"}],true,0));
  assert.ok(!validBatch([frame,tap],true,0));
  assert.ok(!validBatch([event],true,1));
  assert.ok(!validBatch([],true,0));
  assert.ok(validBatch(Array(64).fill(event),false,0));
  assert.ok(!validBatch(Array(65).fill(event),false,0));
  for (const kind of ["end","background"]) assert.ok(!validBatch([{...event,kind},event],true,0));
});
test("observed model switches are separate from retries, no ledger writes",async()=>{
  const sample:RoutingSample={attempts:0,errors:0,switches:0};
  measuredRoute(sample,"a",false);
  measuredRoute(sample,"a",false);
  measuredRoute(sample,"b",true);
  assert.deepEqual([sample.attempts,sample.errors,sample.switches],[3,2,1]);
  const statements:unknown[][]=[];
  const db={query:async(...a:unknown[])=>{statements.push(a);return {rows:[]};}} as unknown as Db;
  await finishTurn(db,42,{account:"person",startedAt:new Date(),micros:2300,own:true,model:"private",sample},"failed");
  assert.equal(statements.length,1);
  assert.match(String(statements[0][0]),/INSERT INTO journey_turns/);
  assert.doesNotMatch(JSON.stringify(statements),/private|charges|pool_lots/);
  const values=statements[0][1] as unknown[];
  assert.equal(values[4],"failed");
  assert.equal(values[12],null);
});
