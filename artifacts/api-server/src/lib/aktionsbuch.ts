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
import { istMisserfolg } from "./werkzeug-ergebnis";
import { randomUUID } from "node:crypto";
import { db, pool, aktionenTable } from "@workspace/db";
import { and, desc, eq, inArray } from "drizzle-orm";
import { fingerabdruck } from "./versandsperre";
import { logger } from "./logger";

/** Werkzeuge, deren Wirkung ausserhalb von Lukas' eigener Datenbank landet. */
const MIT_AUSSENWIRKUNG = new Set(["ruf_an", "telefon_hinweis", "browser_do", "execute_on_host", "mcp_call"]);
export function brauchtAktionsbuch(werkzeug: string): boolean {
  return MIT_AUSSENWIRKUNG.has(werkzeug) || werkzeug.startsWith("mcp__");
}

/** Pro Prozessstart neu: offene Reservierungen frueherer Prozesse sind unklar. */
export const PROZESS = randomUUID();

/** Schluessel unabhaengig von der Reihenfolge der Argumente. */
export function stabil(wert: unknown): string {
  if (Array.isArray(wert)) return `[${wert.map(stabil).join(",")}]`;
  if (wert && typeof wert === "object") {
    return `{${Object.keys(wert as object).sort().map(k => `${JSON.stringify(k)}:${stabil((wert as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(wert ?? null);
}

/** Fehler, bei denen die Aktion beim Gegenueber trotzdem angekommen sein kann. */
export function wirkungUnklar(err: unknown): boolean {
  const e = err as { name?: string; code?: string; message?: string } | null;
  const text = `${e?.name ?? ""} ${e?.code ?? ""} ${e?.message ?? String(err)}`;
  return /AbortError|TimeoutError|ETIMEDOUT|ECONNRESET|EPIPE|socket hang up|fetch failed|network|timed? ?out|Zeitlimit/i.test(text);
}

export type Buch = {
  offeneUnklare(werkzeug: string, fp: string): Promise<{ id: number }[]>;
  reserviere(werkzeug: string, fp: string, unterhaltung: number | undefined): Promise<number | null>;
  schliesse(id: number, status: "erfolgreich" | "fehlgeschlagen" | "unklar", ergebnis: string): Promise<void>;
};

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
  const fp = fingerabdruck(werkzeug, stabil(input));
  let id: number;
  try {
    if ((await buch.offeneUnklare(werkzeug, fp)).length) {
      return `NICHT AUSGEFUEHRT: Ein frueherer Versuch genau dieser Aktion (${werkzeug}) hat keinen Abschluss — ob er beim Gegenueber angekommen ist, ist unklar. ` +
        "Nicht wiederholen und keinen Umweg suchen. Sag {{BETREIBER}}, dass er den Stand pruefen und die Aktion im Dashboard unter Aktionen als geklaert markieren muss.";
    }
    const reserved = await buch.reserviere(werkzeug, fp, unterhaltung);
    if (reserved === null)
      return "NICHT AUSGEFUEHRT: Identische Aktion läuft bereits oder ihr Ergebnis ist unklar. Stand prüfen und nicht erneut ausführen.";
    id = reserved;
  } catch (err) {
    logger.error({ err, werkzeug }, "Aktionsbuch nicht erreichbar; Aktion mit Aussenwirkung wird nicht ausgefuehrt");
    return `NICHT AUSGEFUEHRT: Das Aktionsbuch ist gerade nicht erreichbar, deshalb laeuft "${werkzeug}" nicht (sonst koennte die Aktion unbemerkt doppelt passieren). Sag das ehrlich.`;
  }
  try {
    const ergebnis = await arbeit();
    let uncertain = false;
    try { uncertain = ["uncertain", "unklar"].includes(JSON.parse(ergebnis)?.status); }
    catch { /* Legacy text result. */ }
    const status = uncertain ? "unklar" : istMisserfolg(ergebnis) ? "fehlgeschlagen" : "erfolgreich";
    await buch.schliesse(id, status, ergebnis).catch(() => logger.warn({ id }, "Aktionsbuch: Abschluss nicht gespeichert"));
    return ergebnis;
  } catch (err) {
    const status = wirkungUnklar(err) ? "unklar" : "fehlgeschlagen";
    await buch.schliesse(id, status, err instanceof Error ? err.message : String(err)).catch(() => {});
    throw err;
  }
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
