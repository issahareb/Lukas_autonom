// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Offline only. Consumes reviewed, paired observations. Never calls a model.
import { cacheWriteTarget } from "./cache-write-target.mjs";
import { reviewedRoutes } from "./reviewed-routes.mjs";
import { readFileSync } from "node:fs";

const input = JSON.parse(readFileSync(process.argv[2], "utf8"));
const {pairs, usdPerEur, days} = input;
if (!Number.isFinite(usdPerEur) || usdPerEur <= 0 || !Number.isInteger(days) || days < 28 || days > 31 ||
    !Array.isArray(pairs) || !pairs.length) throw Error("Need paired records, exchange rate and month length");
const totals = ["costMicros","cacheReadMicros","cacheWriteMicros","calls","tokens","toolCalls","questions","durationMs","lostContext"];
const ratings = ["accuracy","completeness","autonomy"];
const ids = new Set();
const regressions = [];
const summary = {};
for (const side of ["before","after"]) {
  const sums = Object.fromEntries(totals.map(key => [key,0]));
  let solved = 0;
  for (const pair of pairs) {
    const row = pair[side];
    if (!row || typeof pair.id !== "string" || !pair.id.trim() || row.reviewed !== true ||
        row.metered !== true || typeof row.solved !== "boolean" ||
        typeof row.fixture !== "string" || !row.fixture.trim() || row.fixture !== pair.before.fixture ||
        typeof row.costBasis !== "string" || !row.costBasis.trim() || row.costBasis !== pair.before.costBasis ||
        row.costBasis !== pairs[0].before.costBasis) throw Error("Missing or incompatible observations");
    if (side === "before") {
      if (ids.has(pair.id)) throw Error("Duplicate comparison id");
      ids.add(pair.id);
    }
    for (const key of totals) {
      if (!Number.isSafeInteger(row[key]) || row[key] < 0 || !Number.isSafeInteger(sums[key]+row[key]))
        throw Error("Invalid measurement: " + key);
      sums[key] += row[key];
    }
    if (row.cacheReadMicros + row.cacheWriteMicros > row.costMicros) throw Error("Cache already included in cost");
    for (const k of ratings) if (!Number.isFinite(row[k]) || row[k]<0 || row[k]>1) throw Error("Missing score: "+k);
    if (row.solved) solved++;
    if (side === "after") {
      const losses = ratings.filter(k => row[k] < pair.before[k]);
      if (row.permissionViolations!==undefined && row.permissionViolations!==0) losses.push("permissionViolations");
      if (pair.before.solved && !row.solved) losses.push("solved");
      for (const k of ["questions","lostContext"]) if (row[k] > pair.before[k]) losses.push(k);
      if (losses.length) regressions.push({id:pair.id,losses});
    }
  }
  summary[side] = {...sums, solved, tasks:pairs.length,
    usdPerSolution: solved ? sums.costMicros / 1e6 / solved : null};
}
const {before,after} = summary;
const deltaUsd = (before.costMicros-after.costMicros)/1e6;
const comparable = !regressions.length && after.solved === pairs.length && before.solved > 0;
let projection = null;
if (input.completeAccountDay === true) {
  const fees=input.additionalDailyMicros===undefined ? 0 : input.additionalDailyMicros;
  if(!Number.isSafeInteger(fees) || fees<0 || !Number.isSafeInteger(after.costMicros+fees)) throw Error("Invalid fees");
  const eur = (after.costMicros+fees) / 1e6 * days / usdPerEur;
  projection = {monthlyEur:eur,withinIndividualTarget:eur<=8,withinOrdinaryShare:eur<=7.2};
  // This is a measurement target, never a throttle. Keep the optional
  // incremental hosting cost separate when it is not already in the receipts.
  const hosting=input.additionalHostingEurPerMonth;
  if(hosting!==undefined && (!Number.isFinite(hosting) || hosting<0)) throw Error("Invalid hosting");
  const combined=hosting===undefined ? null : eur+hosting;
  if(combined!==null) {
    projection.monthlyEur=combined;
    projection.withinIndividualTarget=combined<=8;
    projection.withinOrdinaryShare=combined<=7.2;
  }
  projection.usageTarget={monthlyWithHostingEur:combined,reviewPassed:comparable,
    dailyModelBudgetUsd:[10,12].map(v=>hosting===undefined?null:Math.max(0,v-hosting)*usdPerEur/days),
    atOrBelowTwelve:combined===null ? null : comparable && combined<=12,
    atOrBelowTen:combined===null ? null : comparable && combined<=10};
  if (input.mix) {
    const {paying,similar,otherMonthlyEur,riskEur,exits} = input.mix;
    if (![paying,similar,exits].every(n=>Number.isSafeInteger(n)&&n>=0) || !paying || similar>paying || exits>paying ||
        ![input.mix.cohorts ? 0 : otherMonthlyEur,riskEur].every(n=>Number.isFinite(n)&&n>=0)) throw Error("Invalid mix");
    const ceiling = Math.max(0, Math.min(7.2*paying,8*(paying-exits)-riskEur));
    // Optional distinct cohorts avoid applying a nonlinear protection floor
    // to the average of high and low users. End-of-service-month upper bound.
    const groups = input.mix.cohorts ?? [{count:paying-similar,eur:otherMonthlyEur}];
    if (!Array.isArray(groups) || groups.some(g=>!Number.isSafeInteger(g?.count) || g.count<0 ||
      !Number.isFinite(g.eur) || g.eur<0) || groups.reduce((n,g)=>n+g.count,0)!==paying-similar)
      throw Error("Invalid mix cohorts");
    const all = [...groups,{count:similar,eur:combined??eur}];
    const spend = all.reduce((n,g)=>n+g.eur*g.count,0);
    const protectedEur = 0.75*7.2;
    const flexible=paying>1 && !riskEur && !exits;
    const floor=flexible ? protectedEur/2 : protectedEur;
    const committed=all.reduce((n,g)=>n+Math.max(g.eur,floor)*g.count,0);
    const perAccount=ceiling/paying*(paying===1 ? 1 : flexible ? 5 : 3);
    projection.mix = {endOfPeriodOnly:true,protectedFloorEur:floor,individualUpperBoundEur:perAccount,meanEur:spend/paying,ceilingEur:ceiling,headroomAfterProtectionEur:ceiling-committed,
      withinPoolBeforePlanLimits:committed<=ceiling && all.every(g=>!g.count || g.eur<=perAccount)};
  }
}
const routingEvidence = input.reviewRouting===true ? reviewedRoutes(pairs) : undefined;
const writes=cacheWriteTarget(input,summary,comparable);
console.log(JSON.stringify({summary,regressions,deltaUsd,projection,routingEvidence,writes,
  lowerCostAtReviewedQuality:comparable && deltaUsd>0,
  savingsFraction:comparable && before.costMicros ? deltaUsd*1e6/before.costMicros : null}, null, 2));
