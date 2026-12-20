// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {measuredUsage,werteVerbrauchAus} from "../../src/lib/usage-analysis.ts";

const time=new Date("2026-10-28T12:00:00Z");
const calls=[120,180].map((tokens,i)=>({
  id:"attempt-"+i,rootId:"task-"+i,auftragId:"job-"+i,quelle:"chat",phase:"start",
  provider:"fixture",model:"model",status:"ok",gestartetAt:time,dauerMs:1000,
  eingabe:tokens-30,ausgabe:10,cacheLesen:15,cacheSchreiben:5,
  nachweis:{version:2,accountRef:"demo",requestId:"req-"+i,usage:{cost:[0.02,0.03][i]}},
}));
const [a,b]=calls;
const replay=[a,b,structuredClone(a),structuredClone(b)];
assert.deepEqual(measuredUsage(replay),{gesamt:300,ohneMesswert:0},"Identical receipts cannot be charged twice");
const actual=werteVerbrauchAus([],replay,[],"2026-10-28","2026-10-28",new Date("2026-10-29T14:00:00Z"));
assert.equal(actual.abdeckung.aufrufe,2);
assert.equal(actual.bereiche[0].gesamt,300);
assert.equal(actual.reconciliation.reportedMicros,50_000);
assert.equal(actual.reconciliation.billedMicros,null,"A provider estimate is not an invoice");
assert.equal(actual.reconciliation.savingsEligible,false);
assert.equal(actual.reconciliation.replays,2);

const {reconcileRequests,storedRequests,requestIdFrom,normalizedPrice,matchInvoices}=await import("@workspace/lukas-core/usage/reconcile");
const rates={fresh:1000000,read:100000,write:1500000,output:2000000};
assert.equal(normalizedPrice({fresh:100,read:5,write:1,output:10},rates),122);
assert.equal(normalizedPrice({fresh:100,read:null,write:1,output:10},rates),null);
const requestRows=storedRequests(calls).map((row,i)=>({...row,billedMicros:[20000,30000][i],heldMicros:0}));
const [first,second]=requestRows;
const result=reconcileRequests([...requestRows,...requestRows]);
assert.equal(result.tokens,300);
assert.equal(result.billedMicros,50000);
assert.equal(result.savingsEligible,true);
assert.equal(result.reportedMicros,50000);
assert.equal(result.replays,2);
assert.deepEqual(result.byTask.map(t=>[t.taskId,t.tokens,t.billedMicros]),[["task-0",120,20000],["task-1",180,30000]]);
assert.equal(result.normalizedMicros,null);
assert.equal(result.estimatedMicros,null);
assert.equal(result.infraMicros,null);
for (const patch of [{requestId:null},{account:null},{usage:null},{billedMicros:null},{heldMicros:10},{heldMicros:null}]) {
  const unknown=reconcileRequests([first,{...second,...patch}]);
  assert.equal(unknown.savingsEligible,false,"Missing, held or unidentifiable records cannot support a savings claim");
}
assert.equal(reconcileRequests([first,{...second,usage:null}]).tokens,null);
assert.equal(reconcileRequests([]).savingsEligible,false);
const conflict={...first,billedMicros:0};
for (const duplicate of [conflict,{...first,taskId:"unrelated",attemptId:"another"},{...first,requestId:"other"}]) {
  for (const pair of [[first,duplicate],[duplicate,first]]) {
    const report=reconcileRequests(pair);
    assert.ok(report.conflicts>0);
    assert.equal(report.savingsEligible,false);
    assert.equal(report.billedMicros,null);
  }
}
const overlapping={...second,requestId:first.requestId};
assert.equal(reconcileRequests([first,{...overlapping,account:"another"}]).billedMicros,50000);
assert.equal(reconcileRequests([first,{...overlapping,route:"another"}]).billedMicros,50000);
const extra=["helper","retry","judge","tool","infrastructure"].map((kind,i)=>({
  ...first,kind,requestId:"charge-"+i,attemptId:"extra-"+i,billedMicros:500,
  ...(kind==="tool"||kind==="infrastructure" ? {usage:null} : {}),
}));
const withExtras=reconcileRequests([first,...extra]);
assert.equal(withExtras.billedMicros,22000);
assert.equal(withExtras.infraMicros,500);
assert.equal(withExtras.tokens,480);
assert.equal(withExtras.savingsEligible,true);
assert.equal(reconcileRequests([{...first,normalizedMicros:20,estimatedMicros:25,heldMicros:500}]).heldMicros,500);
assert.throws(()=>reconcileRequests([{...first,billedMicros:-1}]));
assert.throws(()=>reconcileRequests([{...first,billedMicros:5.25}]));
assert.throws(()=>reconcileRequests([{...first,billedMicros:Number.MAX_SAFE_INTEGER},second]));
assert.equal(requestIdFrom(new Headers({"x-request-id":"safe-123"})),"safe-123");
assert.equal(requestIdFrom(new Headers({"request-id":"req_11"})),"req_11");
assert.equal(requestIdFrom(new Headers({"x-request-id":"private message"})),undefined);
assert.equal(requestIdFrom(new Headers({"x-request-id":"sk-test-super-secret"})),undefined);
assert.equal(requestIdFrom(new Headers({"x-request-id":"111","request-id":"222"})),undefined);
const invoices = requestRows.map(({account,route,requestId,attemptId,billedMicros})=>({
  account,route,requestId,attemptId,billedMicros,currency:"USD"
}));
const open = requestRows.map(item=>({...item,billedMicros:null,heldMicros:22000}));
const billed = matchInvoices(open,[invoices[1],invoices[0],invoices[1]]);
assert.equal(billed.billedMicros,50000);
assert.equal(billed.heldMicros,44000,"Invoice import never releases an outstanding hold");
assert.equal(billed.savingsEligible,false);
assert.equal(billed.invoiceReplays,1);
assert.equal(matchInvoices(open,[invoices[1]]).billedMicros,null);
for(const patch of [{requestId:"foreign"},{attemptId:"wrong"},{route:"other"},{account:"other"},{currency:"EUR"},{billedMicros:-1}]) {
  assert.throws(()=>matchInvoices(open,[{...invoices[0],...patch}]));
}
assert.throws(()=>matchInvoices(open,[...invoices,{...invoices[1],billedMicros:1}]));
assert.throws(()=>matchInvoices([first],[{...invoices[0],billedMicros:1}]));
assert.equal(open[0].billedMicros,null);
const dir=mkdtempSync(join(tmpdir(),"usage-fixture-"));
try {
  const file=join(dir,"input.json");
  writeFileSync(file,JSON.stringify({calls:replay,invoices,rates:[{route:first.route,perMillionMicros:rates}]}));
  const aggregate=JSON.parse(execFileSync(process.execPath,["--import","tsx",
    fileURLToPath(new URL("costs.mjs",import.meta.url)),file],{encoding:"utf8"}));
  assert.equal(aggregate.tokens,300);
  assert.equal(aggregate.billedMicros,50000);
  assert.equal(aggregate.normalizedMicros,298);
  assert.equal(aggregate.taskCount,2);
  assert.ok(!JSON.stringify(aggregate).includes("task-0"));
} finally { rmSync(dir,{recursive:true,force:true}); }
console.log("PASS overlapping usage, replays, costs, conflicts, holds, helpers, retries, judges, tools and infrastructure");
