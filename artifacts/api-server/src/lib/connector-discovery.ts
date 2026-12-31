// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { profileBlocks } from "./sensitive-profile";
import { libLukasToolsMessages as localizedCopy } from "../locales/de";
import { MCP_TOOL_PREFIX, activeServers, callMcpTool } from "./mcp";
import { reviewTool, type ConnectorReview } from "./mcp-contract";
import { LUKAS_TOOLS } from "./lukas-tool-catalog";
import { workspaceTools } from "./workspace-tools";
import { directSshBlocked } from "./host-command-policy";

/*
 * The name is assigned to mcp__<slug>__<tool>. A flat namespace would be a problem — two servers
 * with a search would overwrite each other, and Lukas couldn't tell whose tool he's calling.
 */
function splitMcpToolName(name: string): { slug: string; tool: string } {
  const rest = name.slice(MCP_TOOL_PREFIX.length);
  const sep = rest.indexOf("__");
  if (sep <= 0) throw new Error(localizedCopy.splitMcpToolInvalidMcpToolname(`${name}`));
  return { slug: rest.slice(0, sep), tool: rest.slice(sep + 2) };
}

async function resolveConnector(toolName:string, slug?:string):Promise<ConnectorReview> {
  const value = toolName.trim();
  const qualified = value.startsWith(MCP_TOOL_PREFIX) ? splitMcpToolName(value) : undefined;
  if (qualified && slug !== undefined && slug !== qualified.slug) throw Error("Conflicting MCP destinations");
  const target = qualified?.slug ?? slug;
  const name = qualified?.tool ?? value;
  if (!name) throw new Error(localizedCopy.mcpCallByWithoutToolnamesNothingWorksUse);
  const suitable = (await activeServers()).filter(server =>
    (target === undefined || server.slug === target) && server.tools.some(t => t.name === name));
  if (!suitable.length)
    throw Error(localizedCopy.mcpCallByNoConnectedServerOffersSearch(`${name}`));
  if (suitable.length !== 1)
    throw Error(localizedCopy.mcpCallByAvailableSeveralServers(name,suitable.map(s => s.slug).join(", ")) +
      localizedCopy.mcpCallByServerSpecifyWhichOneMean);
  return reviewTool(suitable[0],name);
}

export async function connectorFor(name:string,input:Record<string,unknown>) {
  if (name.startsWith(MCP_TOOL_PREFIX)) return resolveConnector(name);
  if (name !== "mcp_call") return;
  if (typeof input.tool !== "string" ||
      (input.server !== undefined && (typeof input.server !== "string" || !input.server)) ||
      (input.args !== undefined && (!input.args || typeof input.args !== "object" || Array.isArray(input.args))))
    throw Error("Invalid MCP call");
  return resolveConnector(input.tool,input.server);
}

// Search all permitted tools. Favorites affect order only.
export async function mcpFindTool(query: string): Promise<string> {
  const servers = (await activeServers()).filter((s) => s.enabled);


  const search = query.trim().toLowerCase();
  const hits: string[] = [];
  const words = search.split(/\s+/).filter(Boolean);
  const matches = (text: string) => !words.length || words.some(w => text.toLowerCase().includes(w));
  const isolated = process.env.LUKAS_ISOLATED_WORKSPACE === "workspace";
  const internal = isolated ? [] : LUKAS_TOOLS.filter(t => t.type === "function" && !directSshBlocked(t.function.name) && !profileBlocks(t.function.name));
  for (const t of internal) {
    if (t.type !== "function" || !matches(t.function.name + " " + t.function.description)) continue;
    hits.push(`\n■ ${t.function.name} [intern]\n${t.function.description}\nSchema: ${JSON.stringify(t.function.parameters)}`);
  }
  let total = internal.length;

  for (const server of servers) {
    if (isolated && server.slug !== "workspace") continue;
    const favorites=new Set(server.selectedTools);
    const sorted=server.tools.slice().sort((a,b)=>Number(favorites.has(b.name))-Number(favorites.has(a.name)));
    for (const tool of sorted) {
      if (isolated && !workspaceTools.has(tool.name)) continue;
      total++;
      const text = `${tool.name} ${tool.description ?? ""}`.toLowerCase();
      if (!matches(text)) continue;
      hits.push(
        `\n■ ${MCP_TOOL_PREFIX}${server.slug}__${tool.name}  [Server: ${server.slug}]\n` +
          `  ${(tool.description ?? localizedCopy.sliceMcpFindNoDescription).slice(0, 400)}\n` +
          `  Schema: ${JSON.stringify(tool.inputSchema ?? {}).slice(0, 900)}`,
      );
    }
  }

  if (hits.length === 0) {
    return localizedCopy.mcpFindToolThereSNothingFoundAbout(`${query}`, `${total}`);
  }

  // For many hits, leave out the schemes, otherwise the answer will blow the window that the cover
  // is supposed to protect.
  const short = hits.length > 25;
  const list = short
    ? hits.map((t) => t.split("\n").slice(0, 3).join("\n")).join("")
    : hits.join("");

  return (
    localizedCopy.mcpFindToolTools(`${hits.length}`, `${total}`, `${search ? localizedCopy.subject(`${query}`) : ""}`, `${list.slice(0, 10000)}`) +
    (short
      ? localizedCopy.mcpFindToolInputSchemeSearchMoreSpecifically(`${search || "upscale"}`)
      : "") +
    localizedCopy.mcpFindToolCallingMcpCallToolArgs
  );
}

export async function mcpCallByName(
  toolName: string,
  args: Record<string, unknown>,
  slug?: string,
  conversationId?: number,
  signal?: AbortSignal,
): Promise<string> {
  const target=await resolveConnector(toolName,slug);
  return callMcpTool(target.serverId,target.tool,args,conversationId,target,signal);
}
