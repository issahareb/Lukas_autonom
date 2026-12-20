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
import { db, pool, aktionenTable as actionsTable } from "@workspace/db";
import { and, desc, eq, inArray } from "drizzle-orm";
import { mitAktionsbuch as mitBuch, type Buch } from "@workspace/lukas-core/agent/action-ledger";
import { logger } from "./logger";
import { deliveryKey } from "./delivery-key";
// The rules are at the common core; here only the book in lukas_Aktions.
export { stabil, wirkungUnklar, type Buch } from "@workspace/lukas-core/agent/action-ledger";

/** Tools whose effect lands outside of Lukas' own database. */
const WITH_EXTERNAL_EFFECT = new Set(["email_send", "ruf_an", "telefon_hinweis", "browser_do", "execute_on_host", "mcp_call"]);
function needsActionLedger(tool: string): boolean {
  return WITH_EXTERNAL_EFFECT.has(tool) || tool.startsWith("mcp__");
}

/** New per process start: open reservations of earlier processes are unclear. */
const PROCESS = randomUUID();

const sqlBook: Buch = {
  async offeneUnklare(tool, fp) {
    return db.select({ id: actionsTable.id }).from(actionsTable)
      .where(and(eq(actionsTable.werkzeug, tool), eq(actionsTable.fingerabdruck, fp), inArray(actionsTable.status, ["unklar"])))
      .orderBy(desc(actionsTable.id)).limit(1);
  },
  async reserviere(tool, fp, conversation) {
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
        [tool, fp, conversation ?? null, PROCESS],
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
  async schliesse(id, status, resultValue) {
    await db.update(actionsTable).set({ status, ergebnis: resultValue.slice(0, 2000), updatedAt: new Date() })
      .where(and(eq(actionsTable.id, id), eq(actionsTable.status, "reserviert")));
  },
};

async function withActionLedger(
  tool: string, input: Record<string, unknown>, conversation: number | undefined,
  work: () => Promise<string>, book: Buch = sqlBook,
): Promise<string> {
  if (tool === "email_send") {
    // The operator must be able to resolve even a pre-upgrade SMTP reservation.
    const key = deliveryKey(input.to, input.subject, input.body);
    const linked: Buch = {
      offeneUnklare: () => book.offeneUnklare(tool, key),
      reserviere: () => book.reserviere(tool, key, conversation),
      schliesse: (id, status, result) => book.schliesse(id, status, result),
    };
    return mitBuch(tool, input, conversation, work, linked, { log: logger });
  }
  return mitBuch(tool, input, conversation, work, book, { log: logger });
}

/** At start: what left an earlier process open is unclear — and Operator experiences it. */
async function markOrphanedActions(): Promise<number> {
  const r = await pool.query(`WITH verwaist AS (
      UPDATE lukas_aktionen SET status='unklar', ergebnis='Prozess wurde waehrend der Aktion beendet. Stand beim Gegenueber pruefen.', updated_at=now()
      WHERE status='reserviert' AND prozess <> $1 RETURNING id, werkzeug)
    INSERT INTO lukas_meldungen (betreff, text, dringend)
      SELECT 'Aktion ' || id || ' unklar', 'Die Aktion ' || werkzeug || ' wurde unterbrochen. Bitte Stand pruefen und im Dashboard als geklaert markieren.', true FROM verwaist
    RETURNING betreff`, [PROCESS]);
  return r.rowCount ?? 0;
}

async function listActions(status?: string, limit = 50) {
  const q = db.select().from(actionsTable);
  return (status ? q.where(eq(actionsTable.status, status)) : q).orderBy(desc(actionsTable.id)).limit(Math.min(Math.max(limit, 1), 200));
}

async function clarifyAction(id: number): Promise<boolean> {
  // Review only closes the hold. It never credits a delivery, approves, or dispatches.
  const result = await pool.query(`WITH reviewed AS (
    UPDATE lukas_aktionen SET status='geklaert', updated_at=now()
    WHERE id=$1 AND status='unklar' RETURNING werkzeug, fingerabdruck
  ), released AS (
    UPDATE lukas_versand d SET erledigt=true, ergebnis='reviewed', created_at=now()
    FROM reviewed a WHERE a.werkzeug='email_send' AND d.art='email'
    AND d.fingerabdruck=a.fingerabdruck AND NOT d.erledigt
  ) SELECT 1 FROM reviewed`, [id]);
  return result.rowCount === 1;
}

// Preserve the existing module API for consumers.
export { needsActionLedger as brauchtAktionsbuch };
export { PROCESS as PROZESS };
export { withActionLedger as mitAktionsbuch };
export { markOrphanedActions as markiereVerwaisteAktionen };
export { listActions as listeAktionen };
export { clarifyAction as klaereAktion };
