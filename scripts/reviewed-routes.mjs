// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Reads the same local reviewed pairs as compare-turn-efficiency.mjs.
// No prompts, file names, customer identifiers or answers are exported.
export function reviewedRoutes(pairs, now=Date.now()) {
  const groups = new Map();
  for (const {before:a,after:b} of pairs) {
    if (!a.model || !b.model || a.model===b.model) continue;
    if (a.task!==b.task || a.profile!==b.profile || !a.task || !a.profile ||
        !a.fixture || a.fixture!==b.fixture || !a.costBasis || a.costBasis!==b.costBasis)
      throw Error("Incompatible route comparison");
    const key=JSON.stringify([a.model,b.model,a.task,a.profile]);
    if (!groups.has(key)) groups.set(key,{source:a.model,target:b.model,task:a.task,profile:a.profile,
      samples:0,sourceSolved:0,targetSolved:0,sourceMicros:0,targetMicros:0,regressions:0,measuredAt:now,
      fixtures:new Set()});
    const group=groups.get(key);
    if (group.fixtures.has(a.fixture)) throw Error("Repeated routing fixture");
    group.fixtures.add(a.fixture);
    for (const r of [a,b]) {
      if (r.singleModel!==true || r.reviewed!==true || r.metered!==true || r.synthetic!==false ||
          typeof r.solved!=="boolean" || r.permissionViolations!==0 ||
          !Number.isSafeInteger(r.measuredAt) || r.measuredAt<=0 || r.measuredAt>now ||
          !Number.isSafeInteger(r.costMicros) || r.costMicros<0 ||
          !["accuracy","completeness","autonomy"].every(k=>Number.isFinite(r[k]) && r[k]>=0 && r[k]<=1) ||
          !["lostContext","questions"].every(k=>Number.isSafeInteger(r[k]) && r[k]>=0))
        throw Error("Incomplete independent routing evidence");
      group.measuredAt=Math.min(group.measuredAt,r.measuredAt);
    }
    // Only attach a local endpoint when every reviewed sample attests the
    // same deployment and includes its amortized compute in costMicros.
    if (b.model.startsWith("local:") && b.profile==="general" && b.task==="text") {
      if (!/^[0-9a-f]{64}$/.test(b.endpointSha256??"") || b.includesHosting!==true ||
          (group.samples && group.endpointSha256!==b.endpointSha256))
        throw Error("Missing or mixed self-hosted cost evidence");
      group.endpointSha256=b.endpointSha256;
      group.includesHosting=true;
    }
    group.samples++;
    group.sourceSolved+=Number(a.solved);
    group.targetSolved+=Number(b.solved);
    group.sourceMicros+=a.costMicros;
    group.targetMicros+=b.costMicros;
    if (!b.solved || b.lostContext || b.questions>a.questions ||
        ["accuracy","completeness","autonomy"].some(k=>b[k]<a[k])) group.regressions++;
  }
  return Array.from(groups.values(),({fixtures,...rest})=>rest);
}
