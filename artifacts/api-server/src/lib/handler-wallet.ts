// SPDX-License-Identifier: AGPL-3.0-only
import { sensitiveProfile } from "./sensitive-profile";
import { walletRpc } from "./wallet-rpc";
import type { ToolContext } from "./lukas-tools";
import { type ConnectorReview } from "./mcp-contract";
import type { RecordEvidence } from "@workspace/lukas-core/agent/effect-receipt";

export async function handle(name: string, input: Record<string, unknown>, ctx: ToolContext, actionId?: number, record?:RecordEvidence, connector?:ConnectorReview): Promise<string> {
  switch (name) {
    case "wallet": {
      if (sensitiveProfile === "broker") return walletRpc({op:"tool",input,conversation:ctx.conversationId,
        telephone:ctx.telefonOwnerContactId !== undefined,grant:ctx.walletGrant},ctx.signal);
      const { useWallet } = await import("./wallet");
      return await useWallet(input, ctx.conversationId, ctx.telefonOwnerContactId !== undefined, ctx.walletVersion ?? null);
    }
    default: throw Error("Unregistered module action");
  }
}
