// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Public/critical route error log — visible in the dashboard (GET /api/lukas/debug-log) so that the
// causes of error (e.g. ElevenLabs Custom LLM test) are visible without railway log access. Located
// in the DB instead of in the memory: Railway restarts the container with EVERY variable change, an
// in-memory buffer would practically always be empty as soon as you look at it.

import { db } from "@workspace/db";
import { errorText } from "./error-message";
import { debugLogTable } from "@workspace/db";
import { desc, gte } from "drizzle-orm";
import { logger } from "./logger";

export interface DebugLogEntry {
  time: string;
  scope: string;
  message: string;
}

// Fire-and-forget: a DB error in logging must never erase the actual error handling of the caller.
export function recordDebugEvent(scope: string, err: unknown): void {
  /*
   * About errortext(), so that the cause chain comes along. This is especially important here: from
   * this protocol, self-healing forms its error groups. If EVERY network failure was fetch failed,
   * DNS errors, certificate errors and time limits coincided to ONE group — and the repair chain was
   * presented with a group of thirty errors that had nothing to do with each other.
   */
  const message = errorText(err);
  db.insert(debugLogTable)
    .values({ scope, message })
    .catch((dbErr) => logger.warn({ dbErr }, "Debug log could not be saved"));
}

export async function getDebugLog(limit = 50): Promise<DebugLogEntry[]> {
  const rows = await db
    .select()
    .from(debugLogTable)
    .orderBy(desc(debugLogTable.createdAt))
    .limit(limit);
  return rows.map((r) => ({ time: r.createdAt.toISOString(), scope: r.scope, message: r.message }));
}

/*
 * Two messages, one error. "Container lukas-browser-17 does not exist" and "Containers lukas
 * -browsers-23 does not exist", are the same error, twice. Without this normalization, it would be
 * two separate cases, and that's where all counts fail: what happens is that you only see when the
 * same thing is the same, and everything that differs from case to case comes away — numbers, IDs,
 * UUIDs, addresses, paths, times.
 */
export function errorSignature(scope: string, message: string): string {
  const core = message
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<id>")
    .replace(/https?:\/\/\S+/g, "<url>")
    .replace(/\/[\w./-]{6,}/g, "<pfad>")
    .replace(/\b\d[\d.,:]*\b/g, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  return `${scope}::${core}`;
}

export type FaultGroup = {
  signatur: string;
  scope: string;
  /** The last wording seen — that goes into diagnosis. */
  beispiel: string;
  anzahl: number;
  zuletzt: string;
};

/**
 * The errors of the last few hours, summarized by signature and sorted by frequency, which is the
 * basis for Lukas to notice what is happening — instead of seeing each entry individually and not in
 * context.
 */
export async function errorGroups(hours = 24, exceptScopes: string[] = []): Promise<FaultGroup[]> {
  const since = new Date(Date.now() - hours * 3600 * 1000);
  const rows = await db
    .select()
    .from(debugLogTable)
    .where(gte(debugLogTable.createdAt, since))
    .orderBy(desc(debugLogTable.createdAt))
    .limit(500);

  const groups = new Map<string, FaultGroup>();
  for (const r of rows) {
    if (exceptScopes.includes(r.scope)) continue;
    const signature = errorSignature(r.scope, r.message);
    const existing = groups.get(signature);
    if (existing) {
      existing.anzahl++;
    } else {
      groups.set(signature, {
        signatur: signature,
        scope: r.scope,
        beispiel: r.message,
        anzahl: 1,
        zuletzt: r.createdAt.toISOString(),
      });
    }
  }

  return [...groups.values()].sort((a, b) => b.anzahl - a.anzahl);
}

// Preserve the existing module API for consumers.
export { errorSignature as fehlerSignatur };
export type { FaultGroup as Fehlergruppe };
export { errorGroups as fehlerGruppen };
