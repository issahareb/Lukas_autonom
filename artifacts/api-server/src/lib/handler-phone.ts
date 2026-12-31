// SPDX-License-Identifier: AGPL-3.0-only
import type { ToolContext } from "./lukas-tools";
import { libLukasToolsMessages as localizedCopy } from "../locales/de";
import { type ConnectorReview } from "./mcp-contract";
import type { RecordEvidence } from "@workspace/lukas-core/agent/effect-receipt";
import { startCall } from "./phone";
import { phoneStatus } from "./phone-status";
import { phoneContacts } from "./phone-contacts";

export async function handle(name: string, input: Record<string, unknown>, ctx: ToolContext, actionId?: number, record?:RecordEvidence, connector?:ConnectorReview): Promise<string> {
  switch (name) {
    case "ruf_an":
      return await startCall(String(input.nummer), String(input.anlass ?? ""), ctx.ownerCallGrant, ctx.conversationId, true,record);
    case "telefon_hinweis": {
      if (!ctx.conversationId) return localizedCopy.runToolImplementationHintsUseFieldWhenPhone;
      const { phoneHint } = await import("./phone-notice");
      return await phoneHint(Number(input.anruf_id), String(input.text ?? ""), ctx.conversationId > 0 ? ctx.conversationId : undefined);
    }
    case "telefon_status":
      return await phoneStatus(input);
    case "telefon_einrichtung":
      return (await import("./phone-setup")).phoneSetupStatus();
    case "telefon_kontakte":
      return await phoneContacts(typeof input.suche === "string" ? input.suche : "");
    case "plane_rueckruf": {
      const { scheduleCallback } = await import("./callbacks");
      return await scheduleCallback(input, ctx,record);
    }
    case "storniere_rueckruf": {
      const { cancelCallback } = await import("./callbacks");
      const result=await cancelCallback(String(input.id ?? ""));
      if (result.status==="storniert") record?.({kind:"callback",status:"cancelled",destination:String(result.id),reference:String(result.id)});
      return JSON.stringify(result);
    }
    case "rueckruf_status": {
      const { callbackStatus } = await import("./callbacks");
      return JSON.stringify(await callbackStatus());
    }
    default: throw Error("Unregistered module action");
  }
}
