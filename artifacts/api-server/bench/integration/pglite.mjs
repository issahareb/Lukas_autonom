// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Laeuft der Integrationslauf gegen PGlite (lib/db/pglite.mjs)?
 *
 * Dort teilen sich alle Verbindungen EINE Sitzung. Advisory Locks schliessen
 * deshalb zwischen Verbindungen und Prozessen nichts aus; der PGlite-Betrieb
 * ist ausdruecklich ein einzelner Prozess mit Sperre im Prozess. Die Faelle,
 * die genau diese Sitzungsgrenze pruefen, werden dort als SKIP mit Grund
 * gemeldet, nicht als bestanden — alles andere laeuft unveraendert.
 */
import pg from "pg";

export const PGLITE_GRUND = "PGlite: eine Sitzung für alle Verbindungen — Sperren gelten dort nur im Prozess";

export async function istPglite(url) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try { return /PGlite/.test((await c.query("SELECT version() AS v")).rows[0].v); }
  finally { await c.end(); }
}
