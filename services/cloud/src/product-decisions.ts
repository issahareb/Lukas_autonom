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

type Group = {
  trial:string; arm:string; tester:boolean; assigned:number; mature:number; quick:number;
  n1:number; d1:number; n7:number; d7:number; failed:number; requests:number;
  rated:number; positive:number; stopped:number; previews:number; followed:number;
  ss:number; sr:number; rr:number; ff:number; fp:number; pp:number;
  micros:string|null; estimated:number|null; held:number|null;
};
type Run={trial:string; sealed:boolean; closed:boolean; expired:boolean};
const z=1.959963984540054;
function wilson(p:number,n:number) {
  const scale=1+z*z/n, mid=(p+z*z/(2*n))/scale;
  const radius=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/scale;
  return [mid-radius,mid+radius];
}

function effect(name:Trial,a:Group,b:Group) {
  if (Math.min(a.mature,b.mature)<2) return null;
  if (name==="onboarding-v1") {
    // Newcombe interval using Wilson bounds for independent accounts.
    const x=a.quick/a.mature, y=b.quick/b.mature;
    const [al,au]=wilson(x,a.mature),[bl,bu]=wilson(y,b.mature);
    return {delta:100*(y-x),lower:100*(y-x-Math.hypot(y-bl,au-x)),
      upper:100*(y-x+Math.hypot(bu-y,x-al))};
  }
  // Delta method for sum(Y)/sum(N), with one independent cluster per account.
  function ratio(g:Group) {
    const [y,n,yy,yn,nn]=name==="progress-v1"
      ? [g.stopped,g.requests,g.ss,g.sr,g.rr] : [g.followed,g.previews,g.ff,g.fp,g.pp];
    if (!n) return null;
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

export function comparisons(rows:Group[],runs:Run[],pool:string) {
  return (Object.keys(plans) as Trial[]).map(trial=>{
    const plan=plans[trial],run=runs.find(r=>r.trial===trial);
    const group=(arm:string)=>rows.find(g=>g.trial===trial && !g.tester && g.arm===arm);
    const a=group("A"),b=group("B");
    const ready=!!a && !!b && [a,b].every(g=>g.assigned===plan.perArm &&
      g.mature===plan.perArm && g.n1===plan.perArm && g.n7===plan.perArm);
    const cost=a && b ? costs(trial,a,b) : null;
    const changes=a && b ? quality(a,b) : null;
    const warnings:string[]=[];
    if (changes) for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
      const value=changes[key];
      if (value==null) warnings.push(key+"Missing");
      else if (key==="errors" ? value>limits[key] : value<limits[key]) warnings.push(key);
    }
    const locked=plan.previous!==null && !runs.some(r=>r.trial===plan.previous && r.sealed);
    const incomplete=run?.expired || (run?.sealed && !ready) ||
      (run?.closed && (a?.assigned!==plan.perArm || b?.assigned!==plan.perArm));
    // No interim efficacy decisions, and no positive recommendation on incomplete data.
    const interval=ready && run?.sealed && !incomplete && a && b ? effect(trial,a,b) : null;
    const down=plan.minimum<0;
    const meets=interval && (down ? interval.upper<0 && interval.delta<=plan.minimum+1e-10
      : interval.lower>0 && interval.delta>=plan.minimum-1e-10);
    const worse=interval && (down ? interval.lower>0 : interval.upper<0);
    const state=locked?"locked":incomplete?"incomplete":!run?"planned":
      cost?.exceeded || pool==="blocked" ? "cost":
      !ready || !run.sealed ? "waiting":worse?"worse":
      !interval || !cost || cost.pending || pool!=="ok" || warnings.length ? "review":
      meets?"candidate":"uncertain";
    return {trial,perArm:plan.perArm,minimum:plan.minimum,goal:plan.goal,
      capUSD:plan.cap/1e6,totalCapUSD:plan.cap*plan.perArm/1e6,
      state,interval,changes,limits,warnings,cost};
  });
}
