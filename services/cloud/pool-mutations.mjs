// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { AssertionError } from "node:assert";
import {subject,numeric,disposable,subscriptions,competition,settlements,machine,boundaries} from "./pool-scenarios.mjs";

// Optional standalone runner. Never writes to the checkout or calls a provider.
// Every mutated module is bundled separately. Only a failing assertion following
// a clean baseline can kill a mutant. A survivor or an error fails the run.
const operators=[
  ["target","targetEUR = 8","targetEUR = 9"],
  ["buffer","*9n/10n","*10n/10n"],
  ["churn","unit*(customers-exits)-risk","unit*customers-risk"],
  ["risk","unit*(customers-exits)-risk","unit*(customers-exits)"],
  ["negative room","Math.max(0,ceiling-spend)","ceiling-spend"],
  ["floor","base*0.75","base*0.1"],
  ["fair share","c.remaining-kept","c.remaining"],
  ["member","member && n>1","n>1"],
  ["surplus","c.base*0.5","c.base*0.9"],
  ["rate minimum","rate<0.1","rate<=0.1"],
  ["rate maximum","rate>10","rate>=10"],
  ["integer","!Number.isSafeInteger(value)","false"],
  ["sandbox",'t.environment!=="Production"','false'],
  ["ownership",'t.inAppOwnershipType!=="PURCHASED"','false'],
  ["trial","Number(t.price)<=0","Number(t.price)<0"],
  ["date","from>signed","from>=signed"],
  ["expiry","until<=from","until<from"],
  ["revoked","|| t.revocationDate ||","|| false ||"],
  ["memory","sample.gb*463","sample.gb*0"],
  ["cpu","sample.cpu-prev.cpu)*926","sample.cpu-prev.cpu)*0"],
].map(([label,from,to])=>[label,numeric,["pool-policy",from,to]]);
operators.push(
  ["round-down",numeric,["settlement","safeAmount(Math.ceil(n))","safeAmount(Math.floor(n))"]],
  ["paid-until",boundaries,["pool-schema","p.paid_until>t","p.paid_until>=t"]],
  ["paid-from",boundaries,["pool-schema","p.paid_from<=t","p.paid_from<t"]],
  ["grace",boundaries,["pool-schema","p.paid_until>t","p.expires_at>t"]],
  ["renewal",boundaries,["pool-schema","p.renews IS FALSE","p.renews IS TRUE"]],
  ["eligibility",subscriptions,["pool-schema","p.first_paid_at<=t","true"]],
  ["sticky",subscriptions,["portfolio","|| row.activated ||","|| false ||"]],
  ["pending",subscriptions,["portfolio","coalesce(p.pending_delta,0)","0"]],
  ["fx",subscriptions,["portfolio","$3::numeric,p.actual_rate","$3::numeric,NULL"]],
  ["last-cent",competition,["plans","micros>maximum","micros>=maximum"]],
  ["closing",competition,["plans","item.closing ? Infinity : room, left.paidRoom ?? 0","item.closing ? Infinity : room, item.closing ? Infinity : left.paidRoom ?? 0"]],
  ["minimum",competition,["plans","micros<(item.least ?? 0)","micros<=(item.least ?? 0)"]],
  ["conflict",settlements,["settlement","receipt.digest===digest","true"]],
  ["service-time",settlements,["settlement","item.estimated,h.service_time,id,index","item.estimated,new Date(),id,index"]],
  ["idle",machine,["pool-meter","IDLE = 3 * 60","IDLE = 1 * 60"]],
  ["stale",machine,["pool-meter","meterDelta(before,sample)","meterDelta({up:0,cpu:0},sample)"]],
);
const run=(fn,mutation)=>subject(mutation,m=>fn===numeric?fn(m):disposable(m,fn));
for(const fn of new Set(operators.map(([,fn])=>fn))) await run(fn,null);
const survived=[],errors=[];
let killed=0;
for(const [label,fn,mutation] of operators){
  try{ await run(fn,mutation); survived.push(label); }
  catch(e){
    if(e instanceof AssertionError) killed++;
    else errors.push({label,reason:e instanceof Error?e.message:String(e)});
  }
}
console.log(JSON.stringify({total:operators.length,killed,survived,errors}));
if(survived.length || errors.length) process.exitCode=1;
