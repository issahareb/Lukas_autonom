// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Offline only. Consumes reviewed, paired observations. Never calls a model.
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
  const eur = after.costMicros / 1e6 * days / usdPerEur;
  projection = {monthlyEur:eur,withinIndividualTarget:eur<=8,withinOrdinaryShare:eur<=7.2};
  if (input.mix) {
    const {paying,similar,otherMonthlyEur,riskEur,exits} = input.mix;
    if (![paying,similar,exits].every(n=>Number.isSafeInteger(n)&&n>=0) || !paying || similar>paying || exits>paying ||
        ![otherMonthlyEur,riskEur].every(n=>Number.isFinite(n)&&n>=0)) throw Error("Invalid mix");
    const ceiling = Math.max(0, Math.min(7.2*paying,8*(paying-exits)-riskEur));
    const spend = eur*similar + otherMonthlyEur*(paying-similar);
    const protectedEur = 0.75*7.2;
    const committed = Math.max(eur,protectedEur)*similar + Math.max(otherMonthlyEur,protectedEur)*(paying-similar);
    projection.mix = {meanEur:spend/paying,ceilingEur:ceiling,headroomAfterProtectionEur:ceiling-committed,
      withinPoolBeforePlanLimits:committed<=ceiling && (!similar || eur<=ceiling/paying*(paying===1?1:3))};
  }
}
const routingEvidence = input.reviewRouting===true ? reviewedRoutes(pairs) : undefined;
console.log(JSON.stringify({summary,regressions,deltaUsd,projection,routingEvidence,
  lowerCostAtReviewedQuality:comparable && deltaUsd>0,
  savingsFraction:comparable && before.costMicros ? deltaUsd*1e6/before.costMicros : null}, null, 2));
