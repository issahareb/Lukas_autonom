// SPDX-License-Identifier: AGPL-3.0-only
import type { ToolContext } from "./lukas-tools";
import { motionVideoMessages as motionCopy } from "../locales/de";
import { type ConnectorReview } from "./mcp-contract";
import type { RecordEvidence } from "@workspace/lukas-core/agent/effect-receipt";

export async function handle(name: string, input: Record<string, unknown>, ctx: ToolContext, actionId?: number, record?:RecordEvidence, connector?:ConnectorReview): Promise<string> {
  switch (name) {
    case "motion_video":
      if (!ctx.motionVideo || !ctx.signal) return JSON.stringify({ ok: false, status: "failed", reason: motionCopy.onlyChat });
      return await ctx.motionVideo(input, ctx.signal);
    default: throw Error("Unregistered module action");
  }
}
