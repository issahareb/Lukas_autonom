// SPDX-License-Identifier: AGPL-3.0-only
import type { ToolContext } from "./lukas-tools";
import { type ConnectorReview } from "./mcp-contract";
import type { RecordEvidence } from "@workspace/lukas-core/agent/effect-receipt";
import { notifyOperator } from "./notify";

export async function handle(name: string, input: Record<string, unknown>, ctx: ToolContext, actionId?: number, record?:RecordEvidence, connector?:ConnectorReview): Promise<string> {
  switch (name) {
    case "lese_meldungen": {
      const { readNotices } = await import("./read-notices");
      return await readNotices(input);
    }
    case "lese_anfragen": {
      const { readEnquiries } = await import("./read-enquiries");
      return await readEnquiries(input);
    }
    case "melde_dich_beim_betreiber":
      return await notifyOperator({
        betreff: String(input.betreff ?? ""),
        text: String(input.text ?? ""),
        dringend: input.dringend === true,
      });
    default: throw Error("Unregistered module action");
  }
}
