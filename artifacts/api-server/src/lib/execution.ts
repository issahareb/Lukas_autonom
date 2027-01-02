// SPDX-License-Identifier: AGPL-3.0-only
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { evidenceHash, type Binding } from "@workspace/lukas-core/agent/execution-evidence";
import type { ConnectorReview } from "./mcp-contract";
import { checkedRecipients } from "./email-envelope";

type Execution = Binding & { effect:string; callback?:string; level?:string; reference?:string; actual?:string };
export const executions=new AsyncLocalStorage<Execution>();
export function attest(level:string,reference?:string,actual?:unknown) {
  const b=executions.getStore();
  if(!b)return;
  b.level=level;
  b.reference=reference;
  if(actual!==undefined)b.actual=evidenceHash(actual);
}
export function execution(tool:string,input:Record<string,unknown>, fingerprint:string,
  context?:{connector?:ConnectorReview;callback?:string}) {
  const connector=context?.connector;
  let destination:unknown=input.destination ?? input.sitzung ?? input.anruf_id ?? fingerprint;
  let effect:unknown=[tool,fingerprint];
  if(tool==="ruf_an"){
    destination=input.nummer;
    effect=["dial",destination];
  } else if(tool==="email_send"){
    destination=[...checkedRecipients(input.to,input.subject)].sort();
    effect=["mail",destination,String(input.subject).trim(),String(input.body).replace(/\r\n/g,"\n").trim()];
  } else if(connector){
    destination=[connector.serverId,connector.scope,connector.tool];
    const args=tool==="mcp_call"?input.args??{}:input;
    // Aliases share a hold even if a registration is renewed.
    effect=["connector",connector.slug,connector.tool,args];
  } else if(tool==="cloud_computer"){
    effect=[tool,destination,input.kind,input.name??"",input.source??""];
  } else if(tool==="browser_do" && Array.isArray(input.schritte)){
    const steps=input.schritte;
    const url=steps.find(s=>s.art==="oeffne")?.url;
    destination=[input.sitzung,url];
    if(steps.some(s=>!["oeffne","warte","scrolle"].includes(s.art)))effect=["browser",url??input.sitzung];
  }
  return {tool,action:randomUUID(),attempt:randomUUID(),input:evidenceHash([tool,input]),
    target:evidenceHash(destination),effect:evidenceHash(effect),callback:context?.callback} as Execution;
}
