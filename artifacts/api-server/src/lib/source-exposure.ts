// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

// Scoped reads remain marked until the chat or job is removed. Only the
// in-process cache and the shared anonymous scope use the time window.
const configuredMinutes = process.env.LUKAS_FREMDINHALT_MINUTEN?.trim();
const windowMinutes = configuredMinutes ? Number(configuredMinutes) : 30;
export const FREMD_MINUTES = Number.isFinite(windowMinutes) && windowMinutes > 0 ? windowMinutes : 30;
export const EXTERNAL_CONTENT_SOURCES = new Set([
  "cloud_computer", "attachment_read", "video_review", "external_memory_recall", "firmenwissen_lesen",
  "web_search", "fetch_url", "browse_page", "motion_video", "browser_do", "email_search", "email_read",
  "lese_anfragen", "lese_meldungen", "website_diagnose", "get_moltbook_activity", "ask_subagent", "mcp_call",
  "github_read_path", "github_search_code", "github_list_repos", "read_code_proposal",
]);
const externalContentSince = new Map<string, number>();
export const sourceCacheKey = (conversationId?: number | null) => conversationId === undefined || conversationId === null ? "ohne-unterhaltung" : String(conversationId);

export function isExternalContentSource(tool: string): boolean {
  return EXTERNAL_CONTENT_SOURCES.has(tool) || tool.startsWith("mcp__");
}

export function durableSourceScope(conversationId?: number | null, progressKey?: string) {
  if (conversationId && conversationId > 0) return "chat:" + conversationId;
  if (progressKey) return "job:" + crypto.createHash("sha256").update(progressKey).digest("hex");
  return null;
}

// An unidentified reader may trigger extra scrutiny for other unidentified
// contexts. Never use this shared fallback to bind or redeem an approval.
function sourceMarkerScope(conversationId?: number | null, progressKey?: string) {
  return durableSourceScope(conversationId, progressKey) ?? "unattributed";
}

/** Await this before releasing untrusted contents, including on cache hits.
 * The application clock only drives the additional short-lived process cache.
 * The durable marker uses database time across workers. */
export async function markExternalContent(conversationId: number | null | undefined, tool: string, progressKey?: string): Promise<void> {
  if (!FREMD_MINUTES || !isExternalContentSource(tool)) return;
  externalContentSince.set(sourceCacheKey(conversationId), Date.now());
  if (externalContentSince.size > 2000) {
    const limitValue = Date.now() - FREMD_MINUTES * 60_000;
    for (const [k, t] of externalContentSince) if (t < limitValue) externalContentSince.delete(k);
  }
  const scope = sourceMarkerScope(conversationId, progressKey);
  const chat = conversationId && conversationId > 0 ? conversationId : null;
  await db.execute(sql`
    INSERT INTO lukas_source_marks(scope, conversation_id, last_read)
    VALUES (${scope}, ${chat}, clock_timestamp())
    ON CONFLICT(scope) DO UPDATE SET last_read =
      greatest(lukas_source_marks.last_read, EXCLUDED.last_read)
  `);
}

export async function hasRecentExternalSource(id?: number, progressKey?: string) {
  if (!FREMD_MINUTES) return false;
  if (hasExternalContent(id)) return true;
  const scope = sourceMarkerScope(id, progressKey);
  // Authorisation must never use a stale negative cache. Let storage errors
  // interrupt the action instead of silently assuming the context is clean.
  const marker = await db.execute(sql`
    SELECT 1 FROM lukas_source_marks WHERE scope = ${scope}
    AND (scope <> 'unattributed' OR
         last_read > clock_timestamp() - (${FREMD_MINUTES}::double precision * interval '1 minute'))
  `);
  return marker.rows.length > 0;
}

export function hasExternalContent(conversationId?: number | null): boolean {
  const t = externalContentSince.get(sourceCacheKey(conversationId));
  return t !== undefined && Date.now() - t < FREMD_MINUTES * 60_000;
}
