// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * If the integration run runs against PGlite (lib/db/pglite.mjs)? All connections are shared ONE
 * session there. Advisory locks therefore do not exclude anything between connections and processes;
 * the PGlites operation is expressly a single process with a lock in the process. The cases that
 * check exactly this meeting limit are reported there as SKIP with reason, not as passed –
 * everything else is unchanged.
 */
import pg from "pg";

export const PGLITE_GRUND = "PGlite: eine Sitzung für alle Verbindungen — Sperren gelten dort nur im Prozess";

export async function istPglite(url) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try { return /PGlite/.test((await c.query("SELECT version() AS v")).rows[0].v); }
  finally { await c.end(); }
}
