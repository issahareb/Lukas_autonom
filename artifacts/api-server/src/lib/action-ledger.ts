// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Action book: every action with external impact is reserved beforehand and completed afterwards.
 * THE CASE that this is against: Lukas starts a call, the provider accepts it, then the connection
 * breaks off or a deploy ends the process. For the model, this looks like a failure; it tries again,
 * and the person is called twice. for email (blocked.ts), SMS and scheduled recalls, there was
 * already protection for this, but not for all other tools with effect. THE RULES: A reservation
 * without a conclusion is called "unclear". Unclear is neither success nor failure; the same action
 * (same tool, same arguments) is then NOT blindly repeated until operator marks it as cleared in the
 * dashboard. Repeating an unclear action is the one decision that an agent cannot make alone, which
 * is NOT BREAKDOWN: a successful or neatly failed action may run again. The same browser input or
 * the same host command twice is often desired; double delivery prevents the blocks of the
 * respective canal, not this book. FAIL-CLOSED: If the book is not reachable, the action does not
 * run. Without a reservation, a crash could leave an action that no one knows about.
 */
import { randomUUID } from "node:crypto";
import { db, pool, aktionenTable } from "@workspace/db";
import { and, desc, eq, inArray } from "drizzle-orm";
import { mitAktionsbuch as mitBuch, type Buch } from "@workspace/lukas-core/agent/action-ledger";
import { logger } from "./logger";
// The rules are at the common core; here only the book in lukas_Aktions.
export { stabil, wirkungUnklar, type Buch } from "@workspace/lukas-core/agent/action-ledger";

/** Tools whose effect lands outside of Lukas' own database. */
const MIT_AUSSENWIRKUNG = new Set(["ruf_an", "telefon_hinweis", "browser_do", "execute_on_host", "mcp_call"]);
export function brauchtAktionsbuch(werkzeug: string): boolean {
  return MIT_AUSSENWIRKUNG.has(werkzeug) || werkzeug.startsWith("mcp__");
}

/** New per process start: open reservations of earlier processes are unclear. */
export const PROZESS = randomUUID();

const sqlBuch: Buch = {
  async offeneUnklare(werkzeug, fp) {
    return db.select({ id: aktionenTable.id }).from(aktionenTable)
      .where(and(eq(aktionenTable.werkzeug, werkzeug), eq(aktionenTable.fingerabdruck, fp), inArray(aktionenTable.status, ["unklar"])))
      .orderBy(desc(aktionenTable.id)).limit(1);
  },
  async reserviere(werkzeug, fp, unterhaltung) {
    // The precheck is only advisory. Serialize the authoritative check and
    // reservation across instances, then release the connection before dispatch.
    const client = await pool.connect();
    let discard = false;
    try {
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["aktion:" + fp]);
      const result = await client.query<{ id: number }>(
        `INSERT INTO lukas_aktionen (werkzeug, fingerabdruck, status, unterhaltung, prozess)
         SELECT $1,$2,'reserviert',$3,$4
         WHERE NOT EXISTS (SELECT 1 FROM lukas_aktionen WHERE werkzeug=$1 AND fingerabdruck=$2
                           AND status IN ('reserviert','unklar'))
         RETURNING id`,
        [werkzeug, fp, unterhaltung ?? null, PROZESS],
      );
      await client.query("COMMIT");
      return result.rows[0]?.id ?? null;
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { discard = true; }
      throw error;
    } finally {
      client.release(discard);
    }
  },
  async schliesse(id, status, ergebnis) {
    await db.update(aktionenTable).set({ status, ergebnis: ergebnis.slice(0, 2000), updatedAt: new Date() })
      .where(and(eq(aktionenTable.id, id), eq(aktionenTable.status, "reserviert")));
  },
};

export async function mitAktionsbuch(
  werkzeug: string, input: Record<string, unknown>, unterhaltung: number | undefined,
  arbeit: () => Promise<string>, buch: Buch = sqlBuch,
): Promise<string> {
  return mitBuch(werkzeug, input, unterhaltung, arbeit, buch, { log: logger });
}

/** At start: what left an earlier process open is unclear — and Operator experiences it. */
export async function markiereVerwaisteAktionen(): Promise<number> {
  const r = await pool.query(`WITH verwaist AS (
      UPDATE lukas_aktionen SET status='unklar', ergebnis='Prozess wurde waehrend der Aktion beendet. Stand beim Gegenueber pruefen.', updated_at=now()
      WHERE status='reserviert' AND prozess <> $1 RETURNING id, werkzeug)
    INSERT INTO lukas_meldungen (betreff, text, dringend)
      SELECT 'Aktion ' || id || ' unklar', 'Die Aktion ' || werkzeug || ' wurde unterbrochen. Bitte Stand pruefen und im Dashboard als geklaert markieren.', true FROM verwaist
    RETURNING betreff`, [PROZESS]);
  return r.rowCount ?? 0;
}

export async function listeAktionen(status?: string, limit = 50) {
  const q = db.select().from(aktionenTable);
  return (status ? q.where(eq(aktionenTable.status, status)) : q).orderBy(desc(aktionenTable.id)).limit(Math.min(Math.max(limit, 1), 200));
}

export async function klaereAktion(id: number): Promise<boolean> {
  const r = await db.update(aktionenTable).set({ status: "geklaert", updatedAt: new Date() })
    .where(and(eq(aktionenTable.id, id), eq(aktionenTable.status, "unklar"))).returning({ id: aktionenTable.id });
  return r.length === 1;
}
