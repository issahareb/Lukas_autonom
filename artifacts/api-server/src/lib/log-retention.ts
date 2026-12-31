// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Technical logs grow with every model call and every tool step. Nothing reads them after some
 * weeks, but every backup carries them. Chats, memories, corrections, goals, reports and cost
 * totals per day are not logs and are never touched here.
 */
import { pool } from "@workspace/db";
import { RATING } from "./experience-kind";
import { logger } from "./logger";

const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 5000;
export const DEFAULT_DAYS = 400;

/** Undefined: keep everything. A typing mistake must never delete more than somebody wanted. */
export function retentionDays(value = process.env.LUKAS_LOG_RETENTION_DAYS): number | undefined {
  const text = value?.trim() ?? "";
  if (!text) return DEFAULT_DAYS;
  return /^\d{2,5}$/.test(text) && Number(text) >= 90 ? Number(text) : undefined;
}

// A measured root stays as long as a goal or an accepted result is calculated from it. Calls since a
// balance was entered stay too, because what is left of it is that balance minus these calls.
const NEEDED = `EXISTS (SELECT 1 FROM lukas_ziel_arbeit z WHERE z.root_id = l.root_id) OR EXISTS (SELECT 1 FROM lukas_verbrauch_abnahmen a WHERE a.root_id = l.root_id)`;
const LOGS: { table: string; old: string }[] = [
  { table: "lukas_verbrauch_aufrufe", old: `l.gestartet_at < LEAST($1::timestamptz, (SELECT min(bestaetigt_at) FROM lukas_openai_guthaben)) AND NOT (${NEEDED})` },
  { table: "lukas_verbrauch_auftraege", old: `l.gestartet_at < $1::timestamptz AND NOT (${NEEDED}) AND NOT EXISTS (SELECT 1 FROM lukas_verbrauch_aufrufe c WHERE c.root_id = l.root_id)` },
  { table: "lukas_lauf_schritte", old: "l.created_at < $1::timestamptz" },
  { table: "lukas_erfahrungen", old: `l.created_at < $1::timestamptz AND l.werkzeug <> '${RATING}'` },
];

export async function removeOldLogs(days = retentionDays(), now = Date.now()): Promise<Record<string, number>> {
  const removed: Record<string, number> = {};
  if (days === undefined) return removed;
  const limit = new Date(now - days * DAY_MS);
  for (const { table, old } of LOGS) {
    // In small pieces, so that nobody who is writing has to wait.
    for (let count = BATCH; count === BATCH;) {
      count = (await pool.query(`DELETE FROM ${table} WHERE ctid = ANY(ARRAY(SELECT l.ctid FROM ${table} l WHERE ${old} LIMIT ${BATCH}))`, [limit])).rowCount ?? 0;
      if (count) removed[table] = (removed[table] ?? 0) + count;
    }
  }
  return removed;
}

let timer: ReturnType<typeof setTimeout> | undefined;
export function startLogRetention() {
  if (timer) return;
  const run = async () => {
    try {
      const removed = await removeOldLogs();
      if (Object.keys(removed).length) logger.info({ removed }, "Old technical logs removed");
    } catch (err) {
      logger.warn({ kind: err instanceof Error ? err.name : "unknown" }, "Old technical logs could not be removed");
    } finally {
      if (timer) { timer = setTimeout(run, DAY_MS); timer.unref(); }
    }
  };
  timer = setTimeout(run, 10 * 60 * 1000);
  timer.unref();
}
export function stopLogRetention() { clearTimeout(timer); timer = undefined; }
