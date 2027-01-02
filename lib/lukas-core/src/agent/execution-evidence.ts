// SPDX-License-Identifier: Apache-2.0
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

// Canonical JSON, including JSON's treatment of undefined object properties.
// This key is for matching evidence, never authority to call a tool.
export function evidenceHash(value:unknown):string {
  const json=JSON.stringify(value,(_k,v)=>v && typeof v==="object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v);
  if(json===undefined) throw Error("Missing execution evidence");
  return createHash("sha256").update(json).digest("hex");
}

export type Ticket = {action:string; attempt:string};
export type Binding = Ticket & {tool:string; target:string; input:string};
export function observed(binding:Binding, level:string, result:unknown, reference?:string) {
  const output=evidenceHash(result);
  const ref=reference ? evidenceHash(reference) : null;
  return {version:2,level,output,ref,seal:evidenceHash([2,binding,level,output,ref])};
}

// Authenticated transport envelope. Verify before processing even a negative
// result. The host still needs a channel-specific business acknowledgement.
export function envelope(token:string, ticket:Ticket, request:unknown, response:unknown) {
  return createHmac("sha256",token).update(JSON.stringify(["lukas.execution.v2",ticket.action,ticket.attempt,request,response])).digest("hex");
}
export function unpack<T>(token:string,ticket:Ticket,request:unknown,raw:unknown):T {
  const frame=raw as {proof?:unknown;result?:T};
  if(!frame || typeof frame.proof!=="string" || !/^[0-9a-f]{64}$/.test(frame.proof) ||
    frame.result===undefined || !timingSafeEqual(Buffer.from(frame.proof,"hex"),
      Buffer.from(envelope(token,ticket,request,frame.result),"hex")))
    throw Object.assign(Error("Unconfirmed executor response"),{name:"UnconfirmedAction"});
  return frame.result;
}
