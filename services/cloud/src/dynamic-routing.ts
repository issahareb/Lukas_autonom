// SPDX-License-Identifier: AGPL-3.0-only
import { isChatModel, tier } from "@workspace/lukas-core/model/auto-selection";
import { canTakeOver, chosenRoute, type ModelRoute } from "@workspace/lukas-core/model/model-router";
import { isModelBroken } from "@workspace/lukas-core/model/model-client";
import { onlyTextModel } from "@workspace/lukas-core/model/media";
import { rateFor } from "@workspace/lukas-core/usage/prices";

// Unordered candidate sets. Only catalogued, priced text models may use operator funds.
export const standard = ["anthropic:claude-sonnet-5-6", "google:gemini-4-hydrogen", "openai:gpt-6.1-terra"];
export const reasoning = ["google:gemini-4-neon", "openai:gpt-6.2-sol", "anthropic:claude-sonnet-5-6"];
export const economy = ["openai:gpt-6-luna","google:gemini-3.8-flash","anthropic:claude-haiku-5-5"];
export const advanced = ["google:gemini-4-carbon","anthropic:claude-opus-5-6","openai:gpt-6.3-astra"];
type Health = { at: number; faults: number; ms: number };
const recent = new Map<string,Health>();
const key = (r: ModelRoute) => [r.provider,r.model,r.profile].join(":");
export function observeRoute(route: ModelRoute, ok: boolean, ms: number) {
  const id=key(route), old=recent.get(id), now=Date.now();
  const prev=old && now-old.at<300000 ? old : undefined;
  if (recent.size>512) recent.clear();
  recent.set(id,{at:now, faults:ok ? 0 : (prev?.faults??0)+1,ms:ok ? Math.round((prev?.ms??ms)*0.7+ms*0.3) : prev?.ms??0});
}
function reliability(r:ModelRoute,task:string) {
  // Scores are valid only for this task and profile. Ignore unverifiable or stale samples.
  const raw=process.env.LUKAS_REVIEWED_ROUTES;
  if(!raw || raw.length>100000) return 0;
  try {
    let n=0, solved=0;
    for(const row of JSON.parse(raw)){
      if(row.task!==task || row.profile!==r.profile || !Number.isSafeInteger(row.samples) || row.samples<30 ||
        !Number.isSafeInteger(row.measuredAt) || row.measuredAt>Date.now() || Date.now()-row.measuredAt>30*86400000) continue;
      for(const field of ["source","target"]){
        const wins=row[field+"Solved"];
        if(row[field]!==r.provider+":"+r.model || !Number.isSafeInteger(wins)||wins<0||wins>row.samples) continue;
        n+=row.samples;solved+=wins;
      }
    }
    return n ? (solved/n-0.8)*100 : 0;
  }catch{return 0;}
}
export function rankModels(specs:readonly string[],profile:ModelRoute["profile"],task:string,level:"small"|"normal"|"premium",random=Math.random) {
  const seen=new Set<string>();
  return specs.flatMap(spec=>{
    const route=chosenRoute(spec,profile), id=key(route), {rate,basis}=rateFor(route);
    if(seen.has(id)|| !isChatModel(route.model) || !canTakeOver(route,"chat") || isModelBroken(route.model,route.provider) ||
       (profile==="vision"&&onlyTextModel(route)) || (basis==="fallback" && route.provider!=="local")) return [];
    const size=tier(route.model);
    if(level==="premium" ? size!=="premium" : size==="premium" || (level==="small"&&size!=="klein"&&route.provider!=="local")) return [];
    seen.add(id);
    const health=recent.get(id), elapsed=Date.now()-(health?.at??0);
    const risk=health && elapsed<300000 ? health.faults*100*Math.exp(-elapsed/60000)+Math.min(5,health.ms/5000) : 0;
    const cost=Math.log1p((rate.fresh*3+rate.output)/1000000);
    const match=(profile==="reasoning" || profile==="code" || profile==="long_context") && size==="gross" ? 2 : 0;
    const score=reliability(route,task)+match-risk-cost;
    return [{route:{...route,reason:"Cloud · "+task},score,tie:random()}];
  }).sort((a,b)=>b.score-a.score||b.tie-a.tie).map(x=>x.route);
}
export function chain(routes:ModelRoute[]):ModelRoute|undefined {
  const seen=new Set<string>();
  const valid=routes.filter(r=>{
    const id=key(r)+":"+(r.base??"");
    if(seen.has(id) || (!r.base && !canTakeOver(r,"chat"))) return false;
    seen.add(id);return true;
  });
  const [first,...rest]=valid;
  return first && {...first,exactBackups:true,backup:rest.map(r=>({...r,backup:[],exactBackups:true}))};
}
export function checkFirst(text:string) {
  const lead=text.split(/\b(?:anschlie(?:ß|ss)end|danach|dann|hinterher|afterwards|then)\b/i,1)[0]??"";
  return /\b(?:prüf\w*|pruef\w*|check\w*|überprüf\w*|verify)\b/i.test(lead)
    && /\b(?:installiert|installation|installed|konfiguriert|eingerichtet|vorhanden|configured|available)\b/i.test(lead);
}
