// SPDX-License-Identifier: AGPL-3.0-only
import type { ToolContext } from "./lukas-tools";
import { type ConnectorReview } from "./mcp-contract";
import type { RecordEvidence } from "@workspace/lukas-core/agent/effect-receipt";

export async function handle(name: string, input: Record<string, unknown>, ctx: ToolContext, actionId?: number, record?:RecordEvidence, connector?:ConnectorReview): Promise<string> {
  switch (name) {
    case "lese_website_kennzahlen": {
      const { readWebsiteMetrics } = await import("./website-metrics");
      return await readWebsiteMetrics(input);
    }
    case "website_diagnose": {
      const { diagnoseWebsite } = await import("./website-breakdown");
      return await diagnoseWebsite(input);
    }
    default: throw Error("Unregistered module action");
  }
}
