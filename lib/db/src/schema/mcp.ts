// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { boolean, jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

/*
 * MCP server, which introduces operators to the dashboard. An MCP server teaches Lukas foreign tools
 * — calendar, notion, whatever. The access is via OAuth: Operator logs in to the respective
 * provider, and the provider gives us a token for exactly his account. Why this is in the database
 * and not in the memory: Railway restarts container when it wants. If the OAuth state was in the
 * process, every connection would be gone after each restart and Operator would have to log in
 * again.
 */
export type McpToolSpec = {
  name: string;
  description?: string;
  inputSchema?: unknown;
  /** The server's own marking. It sorts the choice in the dashboard and never grants anything. */
  readOnly?: boolean;
};

export type McpAccessContract = {
  version: 1;
  generation: string;
  destinationHash: string;
  // direct: the operator lets this tool look things up without a question each time. Everything else
  // keeps the approval level of the connection.
  allowed: { name: string; definitionHash: string; direct?: true }[];
};

export const mcpServers = pgTable("lukas_mcp_servers", {
  id: serial("id").primaryKey(),
  // Short name, also appears in the tool name: mcp__<slug>__<tool>
  slug: text("slug").notNull(),
  name: text("name").notNull(),
  url: text("url").notNull(),

  // new | awaiting_auth | connected | error
  status: text("status").notNull().default("new"),
  lastError: text("last_error"),

  /*
   * OAuth state. The SDK expects exactly these building blocks: clientInfo result of the Dynamic
   * Client Registration (client_id/secret) tokens access_token, refresh_tokens, expires_in ...
   * codeVerifier PKCE — must survive the redirect, otherwise the exchange of code for tokens fails
   * oauthState binds the callback to the sign-in flow using a single-use random value.
   * The callback carries no bearer token.
   */
  clientInfo: jsonb("client_info").$type<Record<string, unknown>>(),
  tokens: jsonb("tokens").$type<Record<string, unknown>>(),
  codeVerifier: text("code_verifier"),
  oauthState: text("oauth_state"),

  // Recent tools reported by the server — so that Lukas’ tool list can be set up without a network
  // call.
  tools: jsonb("tools").$type<McpToolSpec[]>().notNull().default([]),
  toolsUpdatedAt: timestamp("tools_updated_at", { withTimezone: true }),
  // Existing registrations initially retain the catalog on record. New
  // remote servers start with a pinned, empty allowlist until reviewed.
  accessContract: jsonb("access_contract").$type<McpAccessContract>(),

  /*
   * Which permitted tools appear in the initial prompt. Empty = the first few automatically. The reason
   * is tangible: Higgsfield reports 81 tools. All of them are sent on EVERY model call — around
   * 20,000 tokens before even a word of conversation comes along. With a minute limit of 30,000
   * tokens, every request is dead, so Operator chooses what he really needs.
   */
  selectedTools: jsonb("selected_tools").$type<string[]>().notNull().default([]),

  /*
   * Standard R2, which means approval before every call, is deliberately strict: what a third-party
   * server actually does under "create_event" or "send_message" we do not know, and the description
   * comes from the server itself. Operator can set a server they trust to R1 in the dashboard.
   */
  riskTier: text("risk_tier").notNull().default("R2"),
  enabled: boolean("enabled").notNull().default(true),

  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const insertMcpServerSchema = createInsertSchema(mcpServers).omit({
  id: true,
  createdAt: true,
});

export type McpServer = typeof mcpServers.$inferSelect;
export type InsertMcpServer = z.infer<typeof insertMcpServerSchema>;
