// SPDX-License-Identifier: AGPL-3.0-only
import type { ToolContext } from "./lukas-tools";
import { libLukasToolsMessages as localizedCopy } from "../locales/de";
import { executeCommand, resetSandbox, executeOnHost } from "./code-sandbox";
import { type ConnectorReview } from "./mcp-contract";
import type { RecordEvidence } from "@workspace/lukas-core/agent/effect-receipt";

export async function handle(name: string, input: Record<string, unknown>, ctx: ToolContext, actionId?: number, record?:RecordEvidence, connector?:ConnectorReview): Promise<string> {
  switch (name) {
    case "cloud_computer": {
      const { destination, ...operation } = input;
      if (!ctx.ownerDashboard || !ctx.computer || !ctx.computerCall || !ctx.signal ||
          destination !== ctx.computer.target || !await ctx.computerCurrent?.())
        throw Error("Cloud computer request is no longer current");
      ctx.signal.throwIfAborted();
      return ctx.computer.run(ctx.computerCall, operation, ctx.signal);
    }
    case "execute_command": {
      if (!ctx.conversationId) throw new Error(localizedCopy.runToolImplementationNoConversationIdAvailableSandbox);
      return await executeCommand(
        ctx.conversationId,
        String(input.command),
        typeof input.timeoutSeconds === "number" ? input.timeoutSeconds : 60,
        ctx.signal,
      );
    }
    case "execute_on_host": {
      return await executeOnHost(
        String(input.command),
        typeof input.timeoutSeconds === "number" ? input.timeoutSeconds : 120,
      );
    }
    case "reset_sandbox": {
      if (!ctx.conversationId) throw new Error(localizedCopy.runToolImplementationNoConversationIdAvailableSandbox);
      return await resetSandbox(ctx.conversationId);
    }
    default: throw Error("Unregistered module action");
  }
}
