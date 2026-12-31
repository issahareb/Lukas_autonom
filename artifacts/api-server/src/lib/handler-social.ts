// SPDX-License-Identifier: AGPL-3.0-only
import type { ToolContext } from "./lukas-tools";
import { type ConnectorReview } from "./mcp-contract";
import type { RecordEvidence } from "@workspace/lukas-core/agent/effect-receipt";

export async function handle(name: string, input: Record<string, unknown>, ctx: ToolContext, actionId?: number, record?:RecordEvidence, connector?:ConnectorReview): Promise<string> {
  switch (name) {
    case "get_moltbook_activity": {
      const { getMoltbookActivitySummary } = await import("./moltbook-worker");
      return await getMoltbookActivitySummary(typeof input.query === "string" ? input.query : undefined);
    }
    default: throw Error("Unregistered module action");
  }
}
