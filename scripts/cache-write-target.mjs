// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

// Offline accounting only. Cache buckets are a subset of costMicros.
// A reduction in writes need not be a reduction in total spend.
export function cacheWriteTarget(input,summary,comparable) {
  const {before,after}=summary;
  const delta=before.cacheWriteMicros-after.cacheWriteMicros;
  const net=before.costMicros-after.costMicros;
  const changes={writeDeltaMicros:delta,otherDeltaMicros:net-delta,netDeltaMicros:net};
  if(input.completeAccountDay!==true) return {...changes,day:null};
  // Explicit zeroes mean already included. Do not silently drop hosting,
  // searches, fallback or other costs missing from the paired observations.
  const fee=input.additionalDailyMicros;
  const monthly=input.additionalHostingEurPerMonth;
  if(fee===undefined || monthly===undefined) return {...changes,day:null};
  if(!Number.isSafeInteger(fee) || fee<0 || !Number.isSafeInteger(after.costMicros+fee) ||
      !Number.isFinite(monthly) || monthly<0 || !Number.isFinite(input.usdPerEur) ||
      input.usdPerEur<=0 || !Number.isInteger(input.days) || input.days<28 || input.days>31)
    throw Error("Invalid daily costs");
  const raw=(after.costMicros+fee)/1e6/input.usdPerEur+monthly/input.days;
  const dailyEur=Math.round(raw*1e9)/1e9; // Avoid rejecting an exact 35-cent boundary on binary rounding.
  const reviewed=comparable && input.pairs.length>0 && input.pairs.every(p=>
    [p.before,p.after].every(r=>r.synthetic===false && r.permissionViolations===0 &&
      r.reviewed===true && r.metered===true && r.solved===true));
  return {...changes,day:{targetEur:0.35,dailyEur,overEur:Math.max(0,dailyEur-0.35),
    reviewed,atTarget:reviewed ? dailyEur<=0.35 : null}};
}
