// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { profileBlocks } from "./sensitive-profile";
import { moduleEnabled } from "./modules";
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
  if (!moduleEnabled("mcp")) throw Error("MCP disabled");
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
export async function mcpFindTool(query: string, names?:readonly string[]): Promise<string> {
  const servers = moduleEnabled("mcp") ? (await activeServers()).filter((s) => s.enabled) : [];


  const search = query.trim().toLowerCase();
  const hits: string[] = [];
  const words = search.split(/\s+/).filter(Boolean);
  const matches = (text: string) => !words.length || words.some(w => text.toLowerCase().includes(w));
  const isolated = process.env.LUKAS_ISOLATED_WORKSPACE === "workspace";
  const internal = isolated || names ? [] : LUKAS_TOOLS.filter(t => t.type === "function" && !directSshBlocked(t.function.name) && !profileBlocks(t.function.name));
  for (const t of internal) {
    if (t.type !== "function" || !matches(t.function.name + " " + t.function.description)) continue;
    hits.push(`\n■ ${t.function.name} [intern]\n${t.function.description}\nSchema: ${JSON.stringify(t.function.parameters)}`);
  }
  const internalCount = hits.length;
  const external: { name: string; description: string; schema: string }[] = [];
  const compact = !isolated && (search !== "" || !!names) && process.env.LUKAS_COMPACT_DISCOVERY !== "0";
  let total = internal.length;

  for (const server of servers) {
    if (isolated && server.slug !== "workspace") continue;
    const favorites=new Set(server.selectedTools);
    const sorted=server.tools.slice().sort((a,b)=>Number(favorites.has(b.name))-Number(favorites.has(a.name)));
    for (const tool of sorted) {
      if (isolated && !workspaceTools.has(tool.name)) continue;
      total++;
      const text = `${tool.name} ${tool.description ?? ""}`.toLowerCase();
      const name = `${MCP_TOOL_PREFIX}${server.slug}__${tool.name}`;
      if(names ? !names.includes(name) : !matches(text) && !(compact && name === query.trim())) continue;
      const schema = JSON.stringify(tool.inputSchema ?? {});
      if (compact) external.push({
        name, description: (tool.description ?? "").slice(0, 400),
        schema,
      });
      hits.push(
        `\n■ ${MCP_TOOL_PREFIX}${server.slug}__${tool.name}  [Server: ${server.slug}]\n` +
          `  ${(tool.description ?? localizedCopy.sliceMcpFindNoDescription).slice(0, 400)}\n` +
          `  Schema: ${schema.slice(0, 900)}`,
      );
    }
  }

  if(names) {
    // All schemas come from this single filtered snapshot. Never infer a
    // missing tool, or return an ambiguous ID as a callable match.
    if(!compact) return "Fehler: Einzelne Namen mit query nachschlagen.";
    const matches=names.map(tool=>{
      const found=external.filter(t=>t.name===tool);
      if(found.length!==1) return {tool,unavailable:true};
      const entry=found[0]!;
      if(entry.schema.length>3000) return {tool,refine:"mcp_find_tool"};
      return {tool,description:entry.description,args:JSON.parse(entry.schema)};
    });
    const data=JSON.stringify({via:"mcp_call",matches});
    if(data.length<=10000) return data;
    return JSON.stringify({refine:"mcp_find_tool",reason:"Split exactTools into smaller groups",tools:names});
  }
  // Only rank within the already allowed catalogue. A fully qualified ID
  // disambiguates connectors even when their tools have identical names.
  const exact = external.filter(t => t.name === query.trim());
  const candidates = exact.length ? exact : internalCount ? [] : external;
  if (candidates.length && candidates.every(t => /^mcp__[a-zA-Z0-9_-]+__[a-zA-Z0-9_-]+$/.test(t.name))) {
    // A single match keeps its full fallback until the caller has actually
    // merged a matching native schema. Never parse markup from a description.
    if (candidates.length === 1) {
      const t = candidates[0]!;
      const result = JSON.stringify({ mcp_match: t.name, description: t.description,
        args: JSON.parse(t.schema), via: "mcp_call" });
      if (result.length <= 10000) return result;
    } else {
      // Share identical schemas by index. Most lists remain directly usable
      // via mcp_call, without adding one function per candidate to every turn.
      const schemas = [...new Set(candidates.map(t => t.schema))];
      const rows = candidates.map(t => ({ tool: t.name, description: t.description.slice(0, 120) }));
      if (rows.length <= 100 && schemas.every(s => s.length <= 900)) {
        const result = JSON.stringify({ via: "mcp_call", argsByIndex: schemas.map(s => JSON.parse(s)),
          matches: rows.map((row, i) => ({ ...row, argsIndex: schemas.indexOf(candidates[i]!.schema) })) });
        if (result.length <= 10000) return result;
      }
      // Never truncate JSON or a tool ID. Refine by the fully qualified name.
      const page = { refine: "mcp_find_tool", total: rows.length, matches: rows.slice(0, 100) };
      while (page.matches.length && JSON.stringify(page).length > 10000) page.matches.pop();
      return JSON.stringify(page);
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
