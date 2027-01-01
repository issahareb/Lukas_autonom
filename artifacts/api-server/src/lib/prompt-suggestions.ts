// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Material for the prompt suggestions on the start page: interrupted work, repositories, connections,
 * goals and the last conversation. No model call and no action. The dashboard writes the sentence in
 * the operator's language and only puts it into the input field, so nothing here is ever an order.
 */
import type { McpServer } from "@workspace/db";
import { githubRequest } from "./github";
import { moduleEnabled } from "./modules";
import { logger } from "./logger";
import { allowedTools } from "./mcp-contract";
import { conversationTitle, plainLine } from "./plain-line";

export type PromptSuggestion = {
  kind: "resume" | "pulls" | "repository" | "connection" | "mail" | "calls" | "goal" | "conversation";
  subject: string;
  /** The newest pull request, or what a goal is about. Shown, never part of an order. */
  detail?: string;
  count?: number;
  conversationId?: number;
  purpose?: Purpose;
};
type Purpose = "calendar" | "mail" | "tasks" | "numbers" | "files" | "other";
type Query = { query: (sql: string) => Promise<{ rows: Row[] }> };
type Row = Record<string, unknown>;

const MAXIMUM = 8;
/** What comes first is the most likely next step; one of each kind before a second one of any. */
const order: PromptSuggestion["kind"][] = ["resume", "pulls", "calls", "repository", "connection", "goal", "mail", "conversation"];

export function rankSuggestions(found: PromptSuggestion[]): PromptSuggestion[] {
  const groups = order.map(kind => found.filter(item => item.kind === kind));
  const ranked: PromptSuggestion[] = [];
  for (let round = 0; groups.some(group => group.length > round); round++)
    for (const group of groups) if (group[round]) ranked.push(group[round]);
  return ranked.slice(0, MAXIMUM);
}

const purposes: [Purpose, RegExp][] = [
  ["calendar", /calend[ae]r|kalender/i],
  ["mail", /mail|outlook/i],
  ["tasks", /linear|jira|asana|trello|todoist|clickup|ticket|aufgabe|tasks?\b/i],
  ["numbers", /analytics|posthog|stripe|\bads\b|umsatz|revenue|metrics/i],
  ["files", /drive|dropbox|notion|sharepoint|files?\b|dateien|ablage|docs?\b/i],
];
/** The name the operator gave says most about a connection, then its address, then its tools. */
export function connectionPurpose(row: Pick<McpServer, "name" | "slug">, tools: { name: string }[]): Purpose {
  for (const text of [row.name + " " + row.slug, tools.slice(0, 40).map(tool => tool.name.replace(/[_-]/g, " ")).join(" ")])
    for (const [purpose, pattern] of purposes) if (pattern.test(text)) return purpose;
  return "other";
}

type Repository = { full_name?: unknown; archived?: unknown; open_issues_count?: unknown };
const REPOSITORY = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;

/** The three repositories with the latest push, and which of them have open pull requests. */
async function readRepositories(): Promise<PromptSuggestion[]> {
  const rows = await githubRequest("/user/repos?sort=pushed&direction=desc&per_page=10");
  if (!Array.isArray(rows)) return [];
  const recent = (rows as Repository[]).filter(row => typeof row.full_name === "string" && REPOSITORY.test(row.full_name) && !row.archived).slice(0, 3);
  return Promise.all(recent.map(async (row): Promise<PromptSuggestion> => {
    const subject = row.full_name as string;
    // GitHub counts pull requests as issues: without any there is nothing to ask for.
    const open = row.open_issues_count === 0 ? [] : await githubRequest(`/repos/${subject}/pulls?state=open&per_page=30`).catch(() => []);
    if (!Array.isArray(open) || !open.length) return { kind: "repository", subject };
    const detail = plainLine((open[0] as { title?: unknown }).title, 90);
    return { kind: "pulls", subject, ...(detail && { detail }), count: open.length };
  }));
}

/*
 * GitHub answers over the network, the start page does not wait for that. An answer is kept for ten
 * minutes, a failure for two, and simultaneous visits share one request.
 */
type Kept = { until: number; found: PromptSuggestion[] };
let kept: Kept | null = null;
let running: Promise<Kept> | null = null;
export function resetRepositories() { kept = null; running = null; }

async function repositories(patience: number): Promise<{ found: PromptSuggestion[]; pending: boolean }> {
  if (!process.env.GITHUB_TOKEN) return { found: [], pending: false };
  if (kept && kept.until > Date.now()) return { found: kept.found, pending: false };
  running ??= readRepositories()
    .then(found => ({ found, until: Date.now() + 10 * 60_000 }))
    .catch(err => { logger.warn({ err }, "Repositories for prompt suggestions not readable"); return { found: kept?.found ?? [], until: Date.now() + 2 * 60_000 }; })
    .then(value => { kept = value; running = null; return value; });
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>(resolve => { timer = setTimeout(resolve, patience, null); });
  const value = await Promise.race([running, late]);
  clearTimeout(timer);
  return value ? { found: value.found, pending: false } : { found: kept?.found ?? [], pending: true };
}

const firstMessage = "(SELECT left(m.content,400) FROM lukas_messages m WHERE m.conversation_id=c.id AND m.role='user' ORDER BY m.id LIMIT 1) AS first";
const text = (value: unknown) => typeof value === "string" ? value : "";

/** What Lukas already knows himself. A running task is not offered: only what stopped on the way. */
async function readOwnState(db: Query): Promise<PromptSuggestion[]> {
  const [work, talks, goals, calls] = await Promise.all([
    db.query(`SELECT c.id, c.title, ${firstMessage} FROM lukas_arbeitsfortschritt w JOIN lukas_conversations c ON c.id=w.conversation_id
      WHERE w.scope='conversation:'||c.id AND w.updated_at > now() - interval '14 days'
        AND (w.status='interrupted' OR (w.status='running' AND w.updated_at < now() - interval '1 hour'))
      ORDER BY w.updated_at DESC LIMIT 2`),
    db.query(`SELECT c.id, c.title, ${firstMessage} FROM lukas_conversations c
      JOIN (SELECT conversation_id, max(created_at) AS at FROM lukas_messages WHERE created_at > now() - interval '14 days' GROUP BY conversation_id) l ON l.conversation_id=c.id
      WHERE c.title NOT LIKE 'WhatsApp%' ORDER BY l.at DESC LIMIT 3`),
    db.query(`SELECT title, description FROM lukas_goals WHERE status='active'
      ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, updated_at DESC LIMIT 2`),
    db.query(`SELECT count(*)::int AS count FROM lukas_telefon_anfragen t WHERE status='neu'
      AND NOT EXISTS (SELECT 1 FROM lukas_phone_inbox_settings s WHERE s.id=1 AND s.personal_number=t.nummer)`),
  ]);
  const talk = (kind: "resume" | "conversation") => (row: Row): PromptSuggestion =>
    ({ kind, subject: conversationTitle(text(row.title), text(row.first)), conversationId: Number(row.id) });
  const interrupted = new Set(work.rows.map(row => row.id));
  const fresh = Number(calls.rows[0]?.count ?? 0);
  return [
    ...work.rows.map(talk("resume")),
    ...talks.rows.filter(row => row.first && !interrupted.has(row.id)).slice(0, 1).map(talk("conversation")),
    ...goals.rows.map((row): PromptSuggestion => {
      const detail = plainLine(row.description, 140);
      return { kind: "goal", subject: plainLine(row.title), ...(detail && { detail }) };
    }),
    ...(fresh ? [{ kind: "calls" as const, subject: "", count: fresh }] : []),
  ];
}

/** Only connections Lukas may really use: signed in, switched on and with at least one released tool. */
function usableConnections(rows: McpServer[]): PromptSuggestion[] {
  return rows.filter(row => row.enabled && row.status === "connected").flatMap((row): PromptSuggestion[] => {
    const tools = allowedTools(row);
    return tools.length ? [{ kind: "connection", subject: plainLine(row.name, 40), purpose: connectionPurpose(row, tools) }] : [];
  }).slice(0, 3);
}

export async function promptSuggestions(db: Query, connections: () => Promise<McpServer[]>, patience = 1_200) {
  const [own, servers, github] = await Promise.all([readOwnState(db), connections(), repositories(patience)]);
  const mail: PromptSuggestion[] = moduleEnabled("mail") && process.env.EMAIL_USER && process.env.EMAIL_APP_PASSWORD ? [{ kind: "mail", subject: "" }] : [];
  const found = [...own, ...github.found, ...usableConnections(servers), ...mail].filter(item => item.subject || item.kind === "mail" || item.kind === "calls");
  return { suggestions: rankSuggestions(found), pending: github.pending };
}
