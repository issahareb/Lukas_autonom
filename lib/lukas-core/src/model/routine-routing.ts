// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import type { Benchmark } from "./reviewed-routing";
import type { ModelRoute } from "./model-router";

type LocalReport=Benchmark & {endpointSha256:string;includesHosting:boolean};

// A report can rank existing servers, never create a new destination.
export function reviewedRoutine(source:ModelRoute, servers:ModelRoute[], task:string,
  raw=process.env.LUKAS_ROUTINE_REVIEWS, now=Date.now()):ModelRoute|undefined {
  if(!raw || raw.length>100000 || source.base || source.provider==="local" ||
     source.profile!=="general" || task!=="text") return;
  try {
    const reports:LocalReport[]=JSON.parse(raw);
    if(!Array.isArray(reports)) return;
    let best:ModelRoute|undefined, cost=Infinity;
    for(const server of servers) {
      if(server.provider!=="local" || !server.base || !server.context || server.context<8192) continue;
      const endpoint=createHash("sha256").update(server.base).digest("hex");
      const matches=reports.filter(r=>r.task===task && r.profile===source.profile &&
        r.source===source.provider+":"+source.model && r.target==="local:"+server.model &&
        r.endpointSha256===endpoint);
      const r=matches[0];
      if(!r || matches.length!==1 || r.includesHosting!==true ||
          ![r.samples,r.sourceSolved,r.targetSolved,r.sourceMicros,r.targetMicros,r.measuredAt]
            .every(n=>Number.isSafeInteger(n) && n>0) ||
          r.measuredAt>now || now-r.measuredAt>30*86400000 || r.samples<30 ||
          r.sourceSolved>r.samples || r.targetSolved!==r.samples || r.regressions!==0 ||
          r.targetMicros>r.sourceMicros*0.95 || r.targetMicros/r.samples>=cost) continue;
      cost=r.targetMicros/r.samples;
      best={...server,profile:source.profile,reason:source.reason+" (reviewed text)",
        reviewedText:true,backup:[source]};
    }
    return best;
  } catch { return; }
}

export function acceptsRoutine(result:{content:string;toolCalls:unknown[];finishReason:string|null},prompt:string) {
  if(result.toolCalls.length || !result.content.trim() ||
     !["stop","end_turn","completed"].includes(result.finishReason??"")) return false;
  const placeholders=prompt.match(/\{\{[a-zA-Z0-9_.-]{1,80}\}\}/g)??[];
  return placeholders.every(token=>result.content.includes(token));
}
