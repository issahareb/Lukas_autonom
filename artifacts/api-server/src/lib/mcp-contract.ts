// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash, randomUUID } from "node:crypto";
import type { McpAccessContract, McpServer, McpToolSpec } from "@workspace/db";
import { stabil as stable } from "@workspace/lukas-core/agent/action-ledger";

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

function destinationHash(row: McpServer) {
  return digest(["mcp:v1", row.id, row.slug, row.url]);
}

// Scope commits to the actual catalog, including the argument schema and
// description. Tokens, tool results and OAuth state never go in a review.
export function grantTools(row: McpServer, names: string[]): McpAccessContract {
  if (!permittedEndpoint(row.slug, row.url) || !validCatalog(row.tools))
    throw Error("Invalid MCP registration");
  const requested = new Set(names);
  const allowed = row.tools.filter(t => requested.has(t.name))
    .map(t => ({ name: t.name, definitionHash: digest(t) }));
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
  return eligible.filter(t => allowed.get(t.name) === digest(t));
}

export function accessRevision(row: McpServer): string {
  return digest([destinationHash(row), row.tools, row.accessContract, row.riskTier, row.enabled, row.status]);
}

export function rotateGrant(row: McpServer) {
  return grantTools(row, allowedTools(row).map(t => t.name));
}

export function reviewTool(row: McpServer, name: string): ConnectorReview {
  const riskTier = row.riskTier;
  if (!row.enabled || row.status !== "connected" ||
      (riskTier !== "R1" && riskTier !== "R2" && riskTier !== "R3"))
    throw Error("MCP registration inactive");
  const tool = allowedTools(row).find(t => t.name === name);
  if (!tool) throw Error("MCP tool unavailable or permission withdrawn");
  return Object.freeze({
    serverId: row.id, slug: row.slug, tool: name, riskTier,
    destination: new URL(row.url).origin,
    scope: digest([destinationHash(row), row.accessContract?.generation ?? "legacy", riskTier, tool]),
  });
}
