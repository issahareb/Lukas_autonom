// SPDX-License-Identifier: AGPL-3.0-only
import type { ToolContext } from "./lukas-tools";
import { libLukasToolsMessages as localizedCopy } from "../locales/de";
import { type ConnectorReview } from "./mcp-contract";
import type { RecordEvidence } from "@workspace/lukas-core/agent/effect-receipt";
import { sendSms } from "./sms";

export async function handle(name: string, input: Record<string, unknown>, ctx: ToolContext, actionId?: number, record?:RecordEvidence, connector?:ConnectorReview): Promise<string> {
  switch (name) {
    case "send_sms": {
      const e = await sendSms({ an: typeof input.an === "string" ? input.an : "", text: typeof input.text === "string" ? input.text : "", quelle: "lukas", conversationId: ctx.conversationId, workStep: ctx.workStep });
      if(e.status==="uncertain") return JSON.stringify({status:"uncertain",reason:"Check SMS status before retrying."});
      if(e.wiederholung) return JSON.stringify({status:"blocked",reason:"Duplicate. No new SMS was sent."});
      if(e.ok && e.reference) record?.({kind:"sms",status:"accepted",destination:e.nummer,reference:e.reference});
      return e.ok
        ? localizedCopy.runToolImplementationSmsOutSegment(`${e.nummer}`, `${e.segmente}`, `${e.preis ? `, ${e.preis}` : ""}`)
        : JSON.stringify({ status: "failed", code: e.status, reason: localizedCopy.runToolImplementationSmsRefused });
    }
    default: throw Error("Unregistered module action");
  }
}
