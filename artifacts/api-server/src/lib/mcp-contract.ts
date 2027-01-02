// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash, randomUUID } from "node:crypto";
import type { McpAccessContract, McpServer, McpToolSpec } from "@workspace/db";
import { stable } from "@workspace/lukas-core/agent/action-ledger";
import { readingTools } from "@workspace/lukas-core/plugin-apps";

import { isWorkspaceEndpoint } from "./workspace-endpoint";
import { workspaceTools as privateTools } from "./workspace-tools";
export const MAX_CATALOG = 4096;
export const TOOL_NAME = /^[a-zA-Z0-9._-]{1,128}$/;
const digest = (value: unknown) => createHash("sha256").update(stable(value)).digest("hex");

export type ConnectorReview = Readonly<{
  scope: string;
  serverId: number;
  slug: string;
  tool: string;
  destination: string;
  reading?:boolean;
  riskTier: "R1" | "R2" | "R3";
}>;

// Applies only to Personal MCP. Model, browser and other service traffic
// are governed separately. Unknown settings are never treated as permission.
export function mcpNetworkMode(): "standard" | "local" | "off" {
  const mode = process.env.LUKAS_MCP_ACCESS ?? "standard";
  return mode === "standard" || mode === "local" ? mode : "off";
}

export function permittedEndpoint(slug: string, value: string): boolean {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(slug) || slug.includes("__")) return false;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.hash) return false;
    const mode = mcpNetworkMode();
    const loopback = ["127.0.0.1", "[::1]"].includes(url.hostname);
    if (mode === "off" || (mode === "local" && !loopback)) return false;
    const local = loopback || url.hostname === "localhost";
    if (process.env.LUKAS_ISOLATED_WORKSPACE === "workspace") {
      return slug === "workspace" && url.href === value && isWorkspaceEndpoint(url);
    }
    return url.protocol === "https:" || (local && url.protocol === "http:");
  } catch { return false; }
}

export function validCatalog(tools: McpToolSpec[]): boolean {
  const names = new Set<string>();
  if (!Array.isArray(tools) || tools.length > MAX_CATALOG) return false;
  for (const tool of tools) {
    if (typeof tool?.name !== "string" || !TOOL_NAME.test(tool.name) || names.has(tool.name)) return false;
    names.add(tool.name);
  }
  return true;
}

// The read-only marking is a hint for the dashboard, not part of what was granted. Leaving it out
// keeps grants from before the marking was stored valid.
const definition = ({readOnly: _hint, ...tool}: McpToolSpec) => tool;

function destinationHash(row: McpServer) {
  return digest(["mcp:v1", row.id, row.slug, row.url]);
}

// Scope commits to the actual catalog, including the argument schema and
// description. Tokens, tool results and OAuth state never go in a review.
// "direct" names the tools that may look something up without a question. Only tools that read can be
// on it, and only as part of the same grant.
export function grantTools(row: McpServer, names: string[], direct: string[] = []): McpAccessContract {
  if (!permittedEndpoint(row.slug, row.url) || !validCatalog(row.tools))
    throw Error("Invalid MCP registration");
  const requested = new Set(names);
  const reading = new Set(direct.length ? readingTools(row.tools) : []);
  if (direct.some(name => !requested.has(name) || !reading.has(name))) throw Error("Only granted reading tools can run without a question");
  const unasked = new Set(direct);
  const allowed = row.tools.filter(t => requested.has(t.name))
    .map(t => ({ name: t.name, definitionHash: digest(definition(t)), ...(unasked.has(t.name) ? { direct: true as const } : {}) }));
  if (allowed.length !== names.length) throw Error("Unknown or duplicate permission");
  return {version: 1, generation: randomUUID(), destinationHash: destinationHash(row), allowed};
}

export function allowedTools(row: McpServer): McpToolSpec[] {
  if (!permittedEndpoint(row.slug, row.url) || !validCatalog(row.tools)) return [];
  const isolated = process.env.LUKAS_ISOLATED_WORKSPACE === "workspace";
  const eligible = row.tools.filter(t => !isolated || privateTools.has(t.name));
  const spec = row.accessContract;
  // A null value denotes a pre-migration installation, not an unrestricted
  // remote catalog. Its existing list is pinned before any refresh.
  if (spec === null) return eligible;
  if (spec?.version !== 1 || typeof spec.generation !== "string" || !spec.generation ||
      spec.destinationHash !== destinationHash(row) || !validCatalog(spec.allowed)) return [];
  const allowed = new Map(spec.allowed.map(t => [t.name, t.definitionHash]));
  return eligible.filter(t => allowed.get(t.name) === digest(definition(t)));
}

/**
 * The granted tools that look something up without a question. Read from the live registration each
 * time: a changed definition, a withdrawn grant or a tool that no longer counts as reading drops out.
 */
export function directTools(row: McpServer): string[] {
  const marked = new Set((row.accessContract?.allowed ?? []).filter(t => t.direct === true).map(t => t.name));
  if (!marked.size || row.riskTier === "R3") return [];
  const reading = new Set(readingTools(row.tools));
  return allowedTools(row).map(t => t.name).filter(name => marked.has(name) && reading.has(name));
}

export function accessRevision(row: McpServer): string {
  return digest([destinationHash(row), row.tools, row.accessContract, row.riskTier, row.enabled, row.status]);
}

export function rotateGrant(row: McpServer) {
  const names = allowedTools(row).map(t => t.name);
  const kept = new Set((row.accessContract?.allowed ?? []).filter(t => t.direct === true).map(t => t.name));
  const reading = new Set(readingTools(row.tools));
  return grantTools(row, names, names.filter(name => kept.has(name) && reading.has(name)));
}

export function reviewTool(row: McpServer, name: string): ConnectorReview {
  const level = row.riskTier;
  if (!row.enabled || row.status !== "connected" ||
      (level !== "R1" && level !== "R2" && level !== "R3"))
    throw Error("MCP registration inactive");
  const tool = allowedTools(row).find(t => t.name === name);
  if (!tool) throw Error("MCP tool unavailable or permission withdrawn");
  const riskTier = level === "R2" && directTools(row).includes(name) ? "R1" : level;
  return Object.freeze({
    serverId: row.id, slug: row.slug, tool: name, riskTier, reading:new Set(readingTools(row.tools)).has(name),
    destination: new URL(row.url).origin,
    scope: digest([destinationHash(row), row.accessContract?.generation ?? "legacy", riskTier, definition(tool)]),
  });
}
