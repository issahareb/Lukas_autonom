// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Aktionsbuch: jede Aktion mit Aussenwirkung wird vorher reserviert und
 * nachher abgeschlossen.
 *
 * DER FALL, gegen den das steht: Lukas startet einen Anruf, der Anbieter nimmt
 * ihn an, dann bricht die Verbindung weg oder ein Deploy beendet den Prozess.
 * Fuer das Modell sieht das aus wie ein Fehlschlag; es versucht es erneut, und
 * die Person wird zweimal angerufen. Bei E-Mail (versandsperre.ts), SMS und
 * geplanten Rueckrufen gab es dafuer schon einen Schutz, bei allen anderen
 * Werkzeugen mit Wirkung nicht.
 *
 * DIE REGEL: Eine Reservierung ohne Abschluss heisst "unklar". Unklar ist
 * weder Erfolg noch Fehlschlag; dieselbe Aktion (gleiches Werkzeug, gleiche
 * Argumente) wird dann NICHT blind wiederholt, bis Betreiber sie im Dashboard als
 * geklaert markiert. Eine unklare Aktion zu wiederholen ist die eine
 * Entscheidung, die ein Agent nicht allein treffen darf.
 *
 * WAS NICHT GESPERRT WIRD: eine erfolgreiche oder sauber gescheiterte Aktion
 * darf wieder laufen. Dieselbe Browser-Eingabe oder derselbe Hostbefehl
 * zweimal ist oft gewollt; doppelte Zustellung verhindern die Sperren der
 * jeweiligen Kanaele, nicht dieses Buch.
 *
 * FAIL-CLOSED: Ist das Buch nicht erreichbar, laeuft die Aktion nicht. Ohne
 * Reservierung koennte ein Absturz eine Aktion hinterlassen, von der niemand
 * weiss.
 */
import { randomUUID } from "node:crypto";
import { db, pool, aktionenTable } from "@workspace/db";
import { and, desc, eq, inArray } from "drizzle-orm";
import { mitAktionsbuch as mitBuch, type Buch } from "@workspace/lukas-core/agent/aktionsbuch";
import { logger } from "./logger";
// Die Regeln stehen im gemeinsamen Kern; hier nur das Buch in lukas_aktionen.
export { stabil, wirkungUnklar, type Buch } from "@workspace/lukas-core/agent/aktionsbuch";

/** Werkzeuge, deren Wirkung ausserhalb von Lukas' eigener Datenbank landet. */
const MIT_AUSSENWIRKUNG = new Set(["ruf_an", "telefon_hinweis", "browser_do", "execute_on_host", "mcp_call"]);
export function brauchtAktionsbuch(werkzeug: string): boolean {
  return MIT_AUSSENWIRKUNG.has(werkzeug) || werkzeug.startsWith("mcp__");
}

/** Pro Prozessstart neu: offene Reservierungen frueherer Prozesse sind unklar. */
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

/** Beim Start: was ein frueherer Prozess offen gelassen hat, ist unklar — und Betreiber erfaehrt es. */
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
