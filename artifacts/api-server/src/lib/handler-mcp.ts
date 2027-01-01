// SPDX-License-Identifier: AGPL-3.0-only
import { discoverTogether } from "./read-cache";
import type { ToolContext } from "./lukas-tools";
import { recordToolSearch } from "./usage-job";
import { workspaceFeedback } from "./workspace-tools";
import { MCP_TOOL_PREFIX, callMcpTool } from "./mcp";
import { type ConnectorReview } from "./mcp-contract";
import { mcpFindTool } from "./connector-discovery";
import type { RecordEvidence } from "@workspace/lukas-core/agent/effect-receipt";

export async function handle(name: string, input: Record<string, unknown>, ctx: ToolContext, actionId?: number, record?:RecordEvidence, connector?:ConnectorReview): Promise<string> {
  // Tools of external MCP servers. AFTER the policy gate — they're not a special case that passes,
  // but run through the same check.
  if (name.startsWith(MCP_TOOL_PREFIX) || name === "mcp_call") {
    if (!connector) throw Error("MCP target not authorized");
    const args = name === "mcp_call" ? (input.args ?? {}) as Record<string, unknown> : input;
    const output = await callMcpTool(connector.serverId,connector.tool,args,ctx.conversationId,connector,ctx.signal);
    return process.env.LUKAS_ISOLATED_WORKSPACE === "workspace" ? workspaceFeedback(input.tool, output) : output;
  }

  switch (name) {
    case "mcp_find_tool": {
      const query = typeof input.query === "string" ? input.query : "";
      const exact=input.exactTools;
      if(exact!==undefined && (query.trim() || !Array.isArray(exact) || !exact.length || exact.length>8 ||
          exact.some(id=>typeof id!=="string" || id.length>200 || !/^mcp__[\w-]+__[\w-]+$/.test(id))))
        return "Fehler: Bis zu acht vollständige MCP-Namen ohne weitere Suchanfrage angeben.";
      const names=Array.isArray(exact) ? [...new Set<string>(exact)] : undefined;
      const result = await discoverTogether(JSON.stringify([query,names]), ctx.signal, () => mcpFindTool(query,names));
      recordToolSearch(result.startsWith("{"));
      return result;
    }
    default: throw Error("Unregistered module action");
  }
}
