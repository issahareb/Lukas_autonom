// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
// Only an operator's paired, independently reviewed report may influence
// ordering. The report cannot introduce a route or change a provider.
type Candidate = { model:string; provider:string; profile:string; base?:string };
export type Benchmark = {
  source:string; target:string; task:string; profile:string; samples:number;
  sourceSolved:number; targetSolved:number; sourceMicros:number; targetMicros:number;
  regressions:number; measuredAt:number;
};
export function preferred<T extends Candidate>(routes:T[], task:string, sameTier:(a:string,b:string)=>boolean,
  raw=process.env.LUKAS_REVIEWED_ROUTES, now=Date.now()):T[] {
  const first=routes[0];
  if (!raw || raw.length>100_000 || !first || first.base || first.provider==="local" ||
      !task || task==="unknown" || routes.length<2) return routes;
  try {
    const evidence:Benchmark[]=JSON.parse(raw);
    if (!Array.isArray(evidence)) return routes;
    let best=0, saving=0;
    for (let i=1;i<routes.length;i++) {
      const other=routes[i];
      if (!other || other.base || other.provider!==first.provider || other.profile!==first.profile ||
          first.model===other.model || !sameTier(first.model,other.model)) continue;
      const matches=evidence.filter(r=>r.task===task && r.profile===first.profile &&
        r.source===first.provider+":"+first.model && r.target===other.provider+":"+other.model);
      if (matches.length!==1) continue;
      const r=matches[0]!;
      if (![r.samples,r.sourceSolved,r.targetSolved,r.sourceMicros,r.targetMicros,r.measuredAt].every(
          n=>Number.isSafeInteger(n)&&n>0) || r.measuredAt>now || now-r.measuredAt>30*86400000 ||
          r.regressions!==0 || r.samples<30 || r.sourceSolved>r.samples ||
          r.targetSolved!==r.samples || r.sourceSolved>r.targetSolved) continue;
      const gain=1-(r.targetMicros/r.targetSolved)/(r.sourceMicros/r.sourceSolved);
      if (gain>saving && gain>=0.05 && r.targetMicros<r.sourceMicros) { best=i; saving=gain; }
    }
    return best ? [routes[best]!,...routes.filter((_,i)=>i!==best)] : routes;
  } catch { return routes; }
}
