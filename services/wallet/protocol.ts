// SPDX-License-Identifier: AGPL-3.0-only
import { walletPlanDigest } from "../../artifacts/api-server/src/lib/wallet-scope";
import { z } from "zod";
import { createHash } from "node:crypto";
import { completedBrowserPlan } from "../../artifacts/api-server/src/lib/browser-receipt";
import type { OperationResult, Step } from "../../artifacts/api-server/src/lib/browser";
const grant = z.strictObject({
  plan:z.string().regex(/^[a-f0-9]{64}$/),
  id:z.number().int().positive(), until:z.number().int().positive(), version:z.string().regex(/^[a-f0-9]{64}$/),
});
const tenant=z.string().min(1).max(63);
const record=z.record(z.string(),z.unknown());
const command=z.discriminatedUnion("op",[
  z.strictObject({op:z.literal("stamp"),tenant}),
  z.strictObject({op:z.literal("tool"),tenant,input:record,conversation:z.number().int().optional(),telephone:z.boolean(),grant:grant.optional()}),
  z.strictObject({op:z.literal("operate"),tenant,input:record,grant}),
]);
export type Backend = {
  tenant:string;
  stamp():Promise<string>;
  claim(id:number,digest:string,until:number):Promise<boolean>;
  tool(input:Record<string,unknown>,conversation:number|undefined,phone:boolean,version:string|null):Promise<string>;
  operate(input:Record<string,unknown>,version:string):Promise<OperationResult>;
};
export async function dispatch(raw:unknown, backend:Backend, now=Date.now()):Promise<string>{
  const msg=command.parse(raw);
  if(msg.tenant!==backend.tenant) throw Error("Scope mismatch");
  if(msg.op==="stamp") return backend.stamp();
  if(msg.op==="tool" && (msg.input.aktion==="liste" || msg.input.aktion==="neues_konto")){
    if(msg.grant) throw Error("Invalid scope");
    return backend.tool(msg.input,msg.conversation,msg.telephone,null);
  }
  if(msg.op==="tool" && msg.input.aktion!=="benutzername") throw Error("Invalid tool");
  const ticket=msg.grant;
  if(!ticket || ticket.plan!==walletPlanDigest(msg.tenant,msg.op,msg.input) || ticket.until<=now || ticket.until>now+30000 || ticket.version!==await backend.stamp())
    throw Error("Approval unavailable");
  if(msg.op==="operate" && (!Array.isArray(msg.input.schritte) || msg.input.schritte.length===0 ||
      msg.input.schritte.length>100 || (msg.input.publicRead!==undefined && msg.input.publicRead!==false) || ["tresor","zugang","schutz"].some(k=>k in msg.input))) throw Error("Invalid plan");
  const digest=createHash("sha256").update(JSON.stringify(msg)).digest("hex");
  // Persist before opening values. A timeout, crash or transport failure never restores authority.
  if(!await backend.claim(ticket.id,digest,ticket.until)) throw Error("Approval consumed");
  if(msg.op==="tool") return backend.tool(msg.input,msg.conversation,msg.telephone,ticket.version);
  const output=await backend.operate(msg.input,ticket.version);
  // No browser text, images, URL, cookies, field names or diagnostics leave this boundary.
  return JSON.stringify({status:"unklar",prefillComplete:completedBrowserPlan(msg.input.schritte as Step[],output),
    detail:"Owner review required. Do not retry."});
}
