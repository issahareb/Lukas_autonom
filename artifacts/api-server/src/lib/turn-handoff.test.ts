// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import { test } from "node:test";
import assert from "node:assert/strict";
import { TurnEfficiency } from "./turn-efficiency";
import { discoverTogether } from "./read-cache";
import { withResultStore } from "@workspace/lukas-core/model/result-store";

test("mixed handoff protects actions, failures and the latest batch",()=>{
  const e = new TurnEfficiency();
  const a = {provider:"openai",model:"first"}, b = {...a,model:"fallback"};
  const calls = ["browse_page","browser_do","mcp_call","fetch_url"].map((name,i)=>({name,id:String(i)}));
  e.observe(a,calls,calls.map(c=>c.name.repeat(30)),[false,false,false,true]);
  assert.equal(e.forRoute(b),undefined);
  e.observe(a,[{name:"fetch_url",id:"fresh"}],["fresh".repeat(80)],[false]);
  assert.equal(e.forRoute(a),undefined);
  assert.deepEqual([...(e.forRoute(b) ?? [])],["0"]);
  e.reset();
  assert.equal(e.forRoute(b),undefined);
});

test("catalog is shared only while pending in the same cancellation scope",async()=>{
  await withResultStore(async()=>{
    let n=0;
    const load=async()=>String(++n);
    const lookup=()=>discoverTogether("git",undefined,load);
    assert.deepEqual(await Promise.all([lookup(),lookup()]),["1","1"]);
    assert.equal(await lookup(),"2");
    await Promise.all([lookup(),discoverTogether("git",new AbortController().signal,load)]);
    assert.equal(n,4);
    await assert.rejects(discoverTogether("git",AbortSignal.abort(),load));
    assert.equal(n,4);
  });
});

test("warm A/B views ignore skipped candidates and later returns do not grow the ID set",()=>{
  const e=new TurnEfficiency();
  const a={provider:"openai",model:"first"}, b={...a,model:"next"}, c={...a,model:"skipped"};
  const step=(route:typeof a,id:string)=>e.observe(route,[{id,name:"fetch_url"}],["body".repeat(80)],[false]);
  step(a,"1"); step(a,"2"); step(a,"3");
  assert.deepEqual([...(e.forRoute(c)??[])],["1","2"]);
  assert.equal(e.forRoute(a),undefined);
  step(a,"4");
  assert.deepEqual([...(e.forRoute(b,new Set(["1","2"]))??[])],["1","2"]);
  step(b,"5");
  assert.equal(e.forRoute(a),undefined);
  step(a,"6");
  assert.deepEqual([...(e.forRoute(b)??[])],["1","2"]);
  assert.deepEqual([...(e.forRoute(c)??[])],["1","2","3","4","5"]);
  e.reset();
  assert.equal(e.forRoute(b),undefined);
});
