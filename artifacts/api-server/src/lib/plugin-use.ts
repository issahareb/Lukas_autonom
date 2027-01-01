// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Which services fit this operator: counted from what Lukas really used and what the operator wrote
 * about in the last sixty days. No model call and no profile. Texts are read here and discarded,
 * the answer holds only the service, the reason and a number.
 */
import { moduleEnabled } from "./modules";
import type { McpServer } from "@workspace/db";
import { pluginAppFor, pluginApps } from "@workspace/lukas-core/plugin-apps";
import { enabledAdapters } from "./optional-tools";
import { telnyxReady } from "./telnyx";
import { twilioAccess } from "./phone";
import { browserServiceConfigured } from "./browser-service";

export type PluginUse = { id: string; reason: "used" | "mentioned" | "goal"; count: number };
type Query = { query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }> };
type Server = Pick<McpServer, "slug" | "url">;

/** Guests write in their own conversations. What they ask for says nothing about the operator. */
const own = "c.title NOT LIKE 'WhatsApp Gast%'";
const recent = "m.created_at > now() - interval '60 days'";

const usedSql = `SELECT step->>'tool' AS tool, substring(step->>'input' from '"server"\\s*:\\s*"([^"]{1,80})"') AS server,
    m.conversation_id AS talk
  FROM lukas_messages m JOIN lukas_conversations c ON c.id=m.conversation_id,
    jsonb_array_elements(CASE WHEN jsonb_typeof(m.steps)='array' THEN m.steps ELSE '[]'::jsonb END) step
  WHERE m.role='assistant' AND ${recent} AND ${own} AND step->>'ok'='true'
  GROUP BY 1,2,3 LIMIT 5000`;
// The newest messages count, so a change of habits shows without waiting two months.
const writtenSql = `SELECT m.conversation_id AS talk, left(m.content,600) AS content
  FROM lukas_messages m JOIN lukas_conversations c ON c.id=m.conversation_id
  WHERE m.role='user' AND ${recent} AND ${own} ORDER BY m.id DESC LIMIT 600`;
const goalSql = "SELECT left(title||' '||coalesce(description,''),600) AS content FROM lukas_goals WHERE status='active' LIMIT 50";

/** Used weighs most, then what was written about, then goals. One conversation counts once. */
export function rankPluginUse(
  steps: { tool: string; server?: string | null; talk: number }[],
  written: { content: string; talk: number }[],
  goals: string[],
  servers: Server[],
): PluginUse[] {
  const bySlug = new Map(servers.flatMap(server => {
    const app = pluginAppFor(server.url);
    return app ? [[server.slug, app.id] as const] : [];
  }));
  const byTool = new Map(pluginApps.flatMap(app => (app.tools ?? []).map(tool => [tool, app.id] as const)));
  const used = new Map<string, Set<number>>();
  for (const step of steps) {
    const slug = step.tool.startsWith("mcp__") ? step.tool.slice(5).split("__")[0]
      : step.tool === "mcp_call" ? step.server ?? "" : undefined;
    const id = slug === undefined ? byTool.get(step.tool) : bySlug.get(slug);
    if (id) used.set(id, (used.get(id) ?? new Set()).add(step.talk));
  }
  return pluginApps.flatMap((app): (PluginUse & { score: number })[] => {
    const uses = used.get(app.id)?.size ?? 0;
    const talks = new Set(written.filter(message => app.words.test(message.content)).map(message => message.talk)).size;
    const aims = goals.filter(goal => app.words.test(goal)).length;
    const score = uses * 3 + talks + aims * 2;
    if (!score) return [];
    const reason = uses ? "used" as const : talks ? "mentioned" as const : "goal" as const;
    return [{ id: app.id, reason, count: uses || talks || aims, score }];
  }).sort((a, b) => b.score - a.score).map(({ score: _score, ...use }) => use);
}

/** Abilities that need no sign-in page but a value on the server. */
export function builtInReady(env: NodeJS.ProcessEnv = process.env): string[] {
  const has = (...names: string[]) => names.every(name => env[name]?.trim());
  return [
    ...(moduleEnabled("github") && has("GITHUB_TOKEN") && enabledAdapters(env.LUKAS_OPTIONAL_TOOLS).has("github") ? ["github"] : []),
    ...(moduleEnabled("mail") && has("EMAIL_USER", "EMAIL_APP_PASSWORD") ? ["mail"] : []),
    ...(moduleEnabled("phone") && (telnyxReady() || (twilioAccess() && has("TWILIO_NUMMER"))) ? ["phone"] : []),
    ...(moduleEnabled("browser") && browserServiceConfigured() ? ["browser"] : []),
  ];
}

export async function pluginUse(db: Query, servers: () => Promise<Server[]>) {
  const [steps, written, goals, connections] = await Promise.all([db.query(usedSql), db.query(writtenSql), db.query(goalSql), servers()]);
  return {
    plugins: rankPluginUse(
      steps.rows.map(row => ({ tool: String(row.tool ?? ""), server: row.server as string | null, talk: Number(row.talk) })),
      written.rows.map(row => ({ content: String(row.content ?? ""), talk: Number(row.talk) })),
      goals.rows.map(row => String(row.content ?? "")), connections),
    ready: builtInReady(),
  };
}
