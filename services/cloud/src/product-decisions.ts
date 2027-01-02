// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { targetEUR, spendFraction } from "./pool-policy";
import type { budgetSummary } from "./portfolio";

// Effects are signed percentage points (B minus A). USD caps are in microdollars.
export const plans = {
  "onboarding-v1": {previous:null, perArm:200, minimum:10, goal:15, cap:30_000},
  "progress-v1": {previous:"onboarding-v1", perArm:723, minimum:-3, goal:-3, cap:20_000},
  "followup-v1": {previous:"progress-v1", perArm:660, minimum:8, goal:8, cap:40_000}
} as const;
export type Trial = keyof typeof plans;
type Summary = Awaited<ReturnType<typeof budgetSummary>>;
export function poolStatus(p:Summary) {
  // Do not debit experiment costs again or compare a daily USD amount with EUR/month.
  const ordinaryEUR=targetEUR*spendFraction;
  const policy={targetEUR,ordinaryEUR,bufferEUR:Math.round((targetEUR-ordinaryEUR)*100)/100};
  if (p.mode!=="enforce" || !p.customers || p.waitingForBuyer || p.legacyBlocked ||
      p.bookedPerPaidMonthEUR==null || p.serviceBoundEUR==null || p.spendableEUR==null)
    return {...policy,state:"unknown"};
  const blocked=p.conflicts || p.meterGaps || p.unfundedEUR || p.riskEUR || p.priorOpenEUR ||
    p.serviceBoundEUR>p.spendableEUR || p.bookedPerPaidMonthEUR>ordinaryEUR ||
    p.overSpendableEUR || p.overTargetEUR;
  return {...policy,state:blocked?"blocked":"ok"};
}

export type Group = {
  archiveAllowed:boolean; contributors:number; withEvent:number; withoutEvent:number;
  trial:string; arm:string; tester:boolean; assigned:number; mature:number; quick:number;
  n1:number; d1:number; n7:number; d7:number; failed:number; requests:number;
  rated:number; positive:number; stopped:number; previews:number; followed:number;
  ss:number; sr:number; rr:number; ff:number; fp:number; pp:number;
  micros:string|null; estimated:number|null; held:number|null;
};
function wilson(p:number,n:number,z:number) {
  const scale=1+z*z/n, mid=(p+z*z/(2*n))/scale;
  const radius=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/scale;
  return [mid-radius,mid+radius];
}

function effect(name:Trial,a:Group,b:Group,z:number) {
  if (Math.min(a.mature,b.mature)<2) return null;
  if (name==="onboarding-v1") {
    // Newcombe interval using Wilson bounds for independent accounts.
    const x=a.quick/a.mature, y=b.quick/b.mature;
    const [al,au]=wilson(x,a.mature,z),[bl,bu]=wilson(y,b.mature,z);
    return {delta:100*(y-x),lower:100*(y-x-Math.hypot(y-bl,au-x)),
      upper:100*(y-x+Math.hypot(bu-y,x-al))};
  }
  // Delta method for sum(Y)/sum(N), with one independent cluster per account.
  function ratio(g:Group) {
    const [y,n,yy,yn,nn]=name==="progress-v1"
      ? [g.stopped,g.requests,g.ss,g.sr,g.rr] : [g.followed,g.previews,g.ff,g.fp,g.pp];
    if (!n || !nn || n*n/nn<30 || g.withEvent<10 || g.withoutEvent<10) return null;
    const p=y/n, residual=yy-2*p*yn+p*p*nn;
    if (!(residual>0)) return null;
    return {p,v:g.mature/(g.mature-1)*residual/(n*n)};
  }
  const x=ratio(a),y=ratio(b);
  if (!x || !y) return null;
  const delta=100*(y.p-x.p), margin=100*z*Math.sqrt(x.v+y.v);
  return {delta,lower:Math.max(-100,delta-margin),upper:Math.min(100,delta+margin)};
}

function costs(name:Trial,a:Group,b:Group) {
  if (!a.mature || !b.mature || a.micros==null || b.micros==null) return null;
  // Compare exact, unrounded totals, including outstanding holds and estimates.
  const na=BigInt(a.mature),nb=BigInt(b.mature),plan=plans[name];
  const diff=BigInt(b.micros)*na-BigInt(a.micros)*nb;
  const cap=BigInt(plan.cap);
  return {perAccountUSD:Number(diff)/(a.mature*b.mature*1e6),totalUSD:Number(diff)/(a.mature*1e6),
    exceeded:diff>cap*na*nb || diff>cap*BigInt(plan.perArm)*na,
    pending:!!(a.held || b.held || a.estimated || b.estimated)};
}

const limits={d1:-3,d7:-3,errors:1,ratings:-3};
function quality(a:Group,b:Group) {
  const delta=(x:number,n:number,y:number,m:number)=>n && m ? 100*(y*n-x*m)/(n*m) : null;
  return {d1:delta(a.d1,a.n1,b.d1,b.n1),d7:delta(a.d7,a.n7,b.d7,b.n7),
    errors:delta(a.failed,a.requests,b.failed,b.requests),
    ratings:delta(a.positive,a.rated,b.positive,b.rated)};
}

// Three single-use interim looks, then one final look at target or timeout.
// Two-sided Bonferroni allocation per experiment, no recycling skipped looks.
const boundaries=[
  {alpha:0.005,z:2.807033768343811},
  {alpha:0.005,z:2.807033768343811},
  {alpha:0.010,z:2.5758293035489004},
  {alpha:0.030,z:2.1700903775845606}
] as const;
export function checkpoint(name:Trial,step:number) {
  return Math.ceil(plans[name].perArm*step/4);
}

// Conditional two-sided Fisher probability. Normalize adjacent hypergeometric
// weights in log space. Only used for independent binary onboarding outcomes.
function exactProbability(a:Group,b:Group) {
  const wins=a.quick+b.quick, low=Math.max(0,wins-b.mature), high=Math.min(a.mature,wins);
  const logs=[0];
  for(let k=low;k<high;k++)
    logs.push(logs[k-low]+Math.log((a.mature-k)*(wins-k)/((k+1)*(b.mature-wins+k+1))));
  const max=Math.max(...logs), observed=logs[a.quick-low];
  let total=0,tail=0;
  for(const log of logs) {
    const w=Math.exp(log-max);
    total+=w;
    if(log<=observed+1e-10) tail+=w;
  }
  return tail/total;
}

export function arms(rows:Group[],trial:Trial) {
  const group=(arm:string)=>rows.find(g=>g.trial===trial && !g.tester && g.arm===arm);
  return [group("A"),group("B")] as const;
}
function primary(trial:Trial,g:Group) {
  const [yes,n]=trial==="onboarding-v1"?[g.quick,g.mature]:
    trial==="progress-v1"?[g.stopped,g.requests]:[g.followed,g.previews];
  return n ? yes/n : null;
}
function observed(trial:Trial,a:Group,b:Group) {
  const x=primary(trial,a),y=primary(trial,b);
  return x==null || y==null ? null : 100*(y-x);
}
function reaches(trial:Trial,delta:number) {
  const minimum=plans[trial].minimum;
  return minimum<0 ? delta<=minimum+1e-10 : delta>=minimum-1e-10;
}

export function evaluate(trial:Trial,rows:Group[],step:number) {
  const [a,b]=arms(rows,trial),boundary=boundaries[step-1];
  if (!a || !b || !boundary || [a,b].some(g=>g.n7!==g.assigned || g.mature!==g.assigned ||
      g.n1!==g.assigned || g.contributors<50 || g.assigned>plans[trial].perArm)) return null;
  const interval=effect(trial,a,b,boundary.z);
  if (!interval) return null;
  const down=plans[trial].minimum<0;
  const passes=trial!=="onboarding-v1" || exactProbability(a,b)<=boundary.alpha;
  const favorable=down ? interval.upper<0 : interval.lower>0;
  const worse=down ? interval.lower>0 : interval.upper<0;
  const signal=!passes?"uncertain":worse?"worse":
    favorable && reaches(trial,interval.delta)?"benefit":"uncertain";
  return {step,confidence:100*(1-boundary.alpha),n:a.assigned+b.assigned,signal,interval};
}
type Evidence=ReturnType<typeof evaluate>;

// Only one coarse release per study, never a sequence of overlapping slices.
// Require distinct accounts on each side of the outcome, not event counts.
export function archive(trial:Trial,rows:Group[]) {
  const [a,b]=arms(rows,trial);
  if (!a || !b || [a,b].some(g=>!g.archiveAllowed || g.n7!==g.assigned || g.contributors<50 ||
      g.withEvent<10 || g.withoutEvent<10)) return null;
  const delta=observed(trial,a,b);
  if(delta==null) return null;
  return {atLeast:50*Math.floor((a.assigned+b.assigned)/50),delta:5*Math.round(delta/5)};
}

export type Run={trial:string; sealed:boolean; closed:boolean; expired:boolean; stopped:boolean;
  step:number; evidence:Evidence; reason:string|null; invalidated:boolean;
  archive:ReturnType<typeof archive>};
export function comparisons(rows:Group[],runs:Run[],pool:string) {
  return (Object.keys(plans) as Trial[]).map(trial=>{
    const plan=plans[trial],run=runs.find(r=>r.trial===trial);
    const [a,b]=arms(rows,trial);
    const ready=!!a && !!b && [a,b].every(g=>g.assigned===g.mature &&
      g.n1===g.assigned && g.n7===g.assigned && g.contributors>=50);
    const cost=a && b ? costs(trial,a,b) : null;
    const changes=a && b ? quality(a,b) : null;
    const warnings:string[]=[];
    if (changes) for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
      const value=changes[key];
      if (value==null) warnings.push(key+"Missing");
      else if (key==="errors" ? value>limits[key] : value<limits[key]) warnings.push(key);
    }
    const locked=plan.previous!==null && !runs.some(r=>r.trial===plan.previous && r.sealed);
    const evidence=run && !run.invalidated && !run.expired ? run.evidence : null;
    const delta=a && b ? observed(trial,a,b) : null;
    const n=(a?.n7??0)+(b?.n7??0);
    const assigned=(a?.assigned??0)+(b?.assigned??0);
    const tier=n<50?"observe":n<100?"trend":n<200?"early":n<plan.perArm*2?"adaptive":"target";
    const closed=!!run && (run.stopped || run.closed || run.sealed || assigned>=2*plan.perArm);
    // A positive boundary stops intake, not the safety follow-up. Require
    // consistency with all later D7 observations and current budget data.
    const state=locked?"locked":!run?"planned":run.expired?"archived":
      run.reason==="interrupted"?"incomplete":
      cost?.exceeded || pool==="blocked"?"cost":
      !run.sealed?(closed?"followup":"waiting"):
      run.invalidated?"review":!ready?"descriptive":
      evidence?.signal==="worse"?"worse":
      !evidence || evidence.signal!=="benefit"?"uncertain":
      !cost || cost.pending || pool!=="ok" || warnings.length ||
      delta==null || !reaches(trial,delta)?"review":"candidate";
    return {trial,perArm:plan.perArm,minimum:plan.minimum,goal:plan.goal,
      capUSD:plan.cap/1e6,totalCapUSD:plan.cap*plan.perArm/1e6,
      state,interval:evidence?.interval??null,changes,limits,warnings,cost,
      tier,n,assigned,delta,sealed:!!run?.sealed,closed,reason:run?.reason,
      next:closed || locked ? null : 2*checkpoint(trial,(run?.step??0)+1),
      confidence:evidence?.confidence,lookSize:evidence?.n,archive:run?.archive};
  });
}
