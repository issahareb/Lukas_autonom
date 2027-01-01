// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { AssertionError } from "node:assert";
import {subject,numeric,disposable,subscriptions,competition,settlements,machine,boundaries} from "./pool-scenarios.mjs";

// Optional standalone runner. Never writes to the checkout or calls a provider.
// Every mutated module is bundled separately. Only a failing assertion following
// a clean baseline can kill a mutant. A survivor or an error fails the run.
import {policyCases,currentCases,opening,exposures,duplicates,cycles,annual,allocation,refundAndRollback} from "./funding-scenarios.mjs";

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
  ["sticky",opening,["portfolio","!row.activated &&","true &&"]],
  ["pending",subscriptions,["portfolio","sum(pending_delta)","sum(pending_delta)*0"]],
  ["fx",subscriptions,["portfolio","least(p.rate,$3::numeric,p.actual_rate)","least(p.rate,$3::numeric)"]],
  ["last-cent",competition,["plans","micros>maximum","micros>=maximum"]],
  ["closing",competition,["plans","item.closing ? Infinity : room, left.paidRoom ?? 0","item.closing ? Infinity : room, item.closing ? Infinity : left.paidRoom ?? 0"]],
  ["minimum",competition,["plans","micros<(item.least ?? 0)","micros<=(item.least ?? 0)"]],
  ["conflict",settlements,["settlement","receipt.digest===digest","true"]],
  ["service-time",settlements,["settlement","item.estimated,h.service_time,id,index","item.estimated,new Date(),id,index"]],
  ["idle",machine,["pool-meter","IDLE = 3 * 60","IDLE = 1 * 60"]],
  ["stale",machine,["pool-meter","boundedReading(before,sample)","meterDelta({up:0,cpu:0},sample)"]],
  ["guest-clock",machine,["pool-meter","Math.max(0,before.elapsed)+0.05","Infinity"]],
  ["cpu-bound",machine,["pool-meter","computerResources.cpu*(seconds+0.02)","Infinity"]],
  ["memory-bound",machine,["pool-meter","Math.min(sample.gb, computerResources.memoryGB)","sample.gb"]],
);
operators.push(
  ["unequal-share",policyCases,["pool-policy","free+alreadyShared","free"]],
  ["round-up",policyCases,["pool-policy","Math.floor(safeAmount(free+alreadyShared)/peers)","Math.ceil(safeAmount(free+alreadyShared)/peers)"]],
  ["single-claimant",policyCases,["pool-policy","peers<2","peers<1"]],
  ["early-credit",opening,["portfolio","!row.customers && !row.legacy","!row.customers"]],
  ["test-budget",opening,["portfolio","config.prelaunch-bound-row.risk","config.prelaunch-row.risk"]],
  ["immediate-start",opening,["pool-funding","IF p.first_paid_at<=clock_timestamp()","IF false AND p.first_paid_at<=clock_timestamp()"]],
  ["period-end",cycles,["pool-funding","greatest(ends,b)","greatest(ends,b) + interval '1 month'"]],
  ["annual",annual,["pool-funding","THEN 12 ELSE 1","THEN 1 ELSE 1"]],
  ["late-net",annual,["settlement","actual-(h.paid?Number(h.micros):0)","actual"]],
  ["uncalled-debt",currentCases.lateBill,["portfolio","row.used+row.debt","row.used"]],
  ["source-fx",exposures,["portfolio","least(pp.rate,pp.actual_rate,$3::numeric)","$3::numeric"]],
  ["wrong-line",exposures,["pool-reconciliation","AND subject=$3 AND amount=$4","AND $3::text IS NOT NULL AND amount=$4"]],
  ["wrong-month",exposures,["pool-reconciliation","'UTC')::date=$5::date\n          AND","'UTC')::date IS NOT NULL\n          AND"]],
  ["partial-release",exposures,["pool-reconciliation","AND amount=$4 AND","AND amount>=$4 AND"]],
  ["key-scope",duplicates,["plans","[account.toLowerCase(),item.attemptKey]","[item.attemptKey]"]],
  ["attempt-conflict",duplicates,["plans","known.fingerprint!==fingerprint","false"]],
  ["replay-status",duplicates,["plans","known.reservation),known.completed","known.reservation),false"]],
  ["active-queue",allocation,["portfolio","w.until_at>period.t","w.until_at<period.t"]],
  ["protection-cache",allocation,["pool-funding","kept=kept+greatest","kept=kept+0*greatest"]],
  ["refund-debt",refundAndRollback,["pool-funding","AND NOT x.revoked)) LOOP",")) LOOP"]],
  ["net-difference",currentCases.estimateDifference,["pool-funding","delta:=delta+NEW.micros","delta:=NEW.micros"]],
);
const run=(fn,mutation)=>subject(mutation,m=>fn===numeric || fn===policyCases?fn(m):disposable(m,fn));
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
