// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { db } from "@workspace/db";
import { meldungen, type Meldung } from "@workspace/db";
import { and, asc, desc, eq } from "drizzle-orm";
import { logger } from "./logger";
import { normalisiereBetreff, meldungIstVeraltet } from "./meldungs-status";

/*
 * Was Lukas von Betreiber braucht.
 *
 * Im autonomen Lauf arbeitet er allein. Braucht er dabei etwas, das nur Betreiber
 * geben kann — eine Entscheidung, einen Zugang, eine Antwort —, stand er
 * bisher still, bis Betreiber zufaellig nachsah.
 *
 * Der erste Versuch schrieb das in den Chat und schickte es aufs Handy. Beides
 * war falsch. Im Chat geht eine Meldung zwischen den Nachrichten unter, und man
 * sieht nicht, was noch offen ist; WhatsApp ist eine Unterbrechung, die Betreiber so
 * nicht wollte.
 *
 * Deshalb ein eigener Ort mit einem Zustand: eine Meldung ist OFFEN, bis Betreiber
 * geantwortet hat. Im Dashboard steht die Zahl der offenen daneben — damit
 * sieht man auf einen Blick, ob Lukas gerade auf etwas wartet.
 */

/*
 * Nicht zweimal dasselbe.
 *
 * Der autonome Lauf startet immer wieder neu. Ohne Sperre landet dieselbe
 * offene Frage bei jedem Durchlauf erneut im Tab — und ein Tab, in dem
 * dieselbe Frage mehrfach steht, wird nicht mehr gelesen. Wie schnell sich
 * das haeuft, haengt am Takt (LUKAS_AUTONOMY_INTERVAL_MIN); dass es sich
 * haeuft, nicht.
 *
 * Die Sperre haengt hier NICHT am Speicher, sondern an der offenen Meldung
 * selbst: solange eine mit demselben Betreff offen ist, kommt keine zweite
 * dazu. Das ueberlebt auch einen Neustart, und es ist die ehrlichere Regel —
 * es geht ja darum, dass die Frage noch unbeantwortet ist.
 */
async function bereitsOffen(betreff: string): Promise<Meldung | undefined> {
  const rows = await db
    .select()
    .from(meldungen)
    .where(eq(meldungen.status, "offen"));
  return rows.find(m => normalisiereBetreff(m.betreff) === normalisiereBetreff(betreff));
}

export async function meldeDichBeimBetreiber(opts: {
  betreff: string;
  text: string;
  dringend?: boolean;
}): Promise<string> {
  const betreff = opts.betreff.trim();
  const text = opts.text.trim();
  if (!betreff || !text) {
    throw new Error("Ohne Betreff und Text weiss {{BETREIBER}} nicht, worum es geht.");
  }

  const offen = await bereitsOffen(betreff);
  if (offen) {
    return (
      `Das liegt bei {{BETREIBER}} schon offen ("${betreff}", seit ` +
      `${offen.createdAt.toLocaleString("de-DE")}). Er hat es also — warte auf seine Antwort ` +
      `und arbeite in der Zwischenzeit an etwas anderem weiter. Noch einmal zu fragen bringt ` +
      `nichts und geht ihm auf die Nerven.`
    );
  }

  const [row] = await db
    .insert(meldungen)
    .values({ betreff, text, dringend: opts.dringend === true })
    .returning();

  logger.info({ id: row.id, betreff }, "Lukas hat sich beim Betreiber gemeldet");

  return (
    `Deine Meldung "${betreff}" liegt jetzt im Dashboard unter "Meldungen" und wartet auf {{BETREIBER}}. ` +
    `Bleib nicht stehen: arbeite an etwas anderem weiter. Seine Antwort bekommst du beim ` +
    `nächsten Lauf vorgelegt.`
  );
}

/*
 * Eine Anfrage von der Website.
 *
 * Bewusst NICHT ueber meldeDichBeimBetreiber(): die Funktion hat oben eine Sperre
 * gegen Wiederholungen, weil Lukas im 30-Minuten-Takt sonst dieselbe Frage
 * 48-mal am Tag stellt. Bei einem Kunden ist genau das falsch herum. Zwei
 * Leute koennen am selben Tag "Neue Anfrage – Max" ausloesen, und der zweite
 * waere still verschwunden. Ein verlorener Interessent ist teurer als ein
 * doppelter Eintrag, also wird hier ohne Sperre eingefuegt.
 *
 * dringend: true ist keine Dramatik, sondern die Wahrheit ueber das Objekt —
 * jemand wartet auf Antwort, und die Meldungsliste sortiert Dringendes sichtbar
 * nach oben.
 */
export async function anfrageVonWebsite(opts: {
  name: string;
  email: string;
  projektart: string;
  firma?: string;
  nachricht: string;
  quelle?: string;
}): Promise<Meldung> {
  const name = opts.name.trim();
  const email = opts.email.trim();
  if (!name || !email) {
    throw new Error("Ohne Name und E-Mail ist eine Anfrage nicht beantwortbar.");
  }

  /* Der Betreff ist das, was Betreiber in der Liste sieht, bevor er irgendetwas
     aufklappt. Also gehoert dorthin, worum es geht und von wem — nicht das
     Wort "Anfrage" allein. */
  const betreff = `Anfrage: ${opts.projektart.trim()} – ${name}`;

  const zeilen = [
    `Name:        ${name}`,
    `E-Mail:      ${email}`,
    opts.firma?.trim() ? `Firma:       ${opts.firma.trim()}` : null,
    `Projektart:  ${opts.projektart.trim()}`,
    `Eingegangen: ${new Date().toLocaleString("de-DE")}`,
    opts.quelle?.trim() ? `Quelle:      ${opts.quelle.trim()}` : null,
    "",
    opts.nachricht.trim() || "(keine Nachricht hinterlassen)",
    "",
    /* Die Antwort in diesem Tab geht an Lukas, nicht an den Kunden. Ohne
       diesen Satz waere das eine naheliegende und teure Verwechslung. */
    `Antworten an: ${email}`,
  ].filter(Boolean);

  const [row] = await db
    .insert(meldungen)
    .values({ betreff, text: zeilen.join("\n"), dringend: true })
    .returning();

  logger.info({ id: row.id, email }, "Anfrage von der Website eingegangen");
  return row;
}

/*
 * Was gerade auf Betreiber wartet — fuer die Startseite.
 *
 * Bewusst die MELDUNGEN SELBST und nicht nur ihre Anzahl. Eine Zahl sagt
 * "irgendetwas liegt an" und verschiebt die Arbeit auf einen zweiten Klick;
 * genau so entstehen Zaehler, die wochenlang auf 3 stehen. Wer den Betreff
 * liest, entscheidet in derselben Sekunde, ob es jetzt dran ist.
 *
 * Aktuell bestätigte Meldungen vor lange ungeprüften. Innerhalb dieser
 * Gruppen: Dringendes zuerst, danach das Älteste.
 */
export async function offeneMeldungen(limit = 5): Promise<Meldung[]> {
  const rows = await db
    .select()
    .from(meldungen)
    .where(eq(meldungen.status, "offen"))
    .orderBy(desc(meldungen.dringend), asc(meldungen.createdAt));
  return rows.sort((a, b) => Number(meldungIstVeraltet(a)) - Number(meldungIstVeraltet(b)) ||
    Number(b.dringend) - Number(a.dringend) || a.createdAt.getTime() - b.createdAt.getTime()).slice(0, limit);
}

export async function bestaetigeMeldung(id: number): Promise<Meldung> {
  const [row] = await db.update(meldungen).set({ geprueftAt: new Date() })
    .where(and(eq(meldungen.id, id), eq(meldungen.status, "offen"))).returning();
  if (!row) throw new Error("Offene Meldung nicht gefunden.");
  return row;
}

export async function listeMeldungen(): Promise<Meldung[]> {
  return db.select().from(meldungen).orderBy(desc(meldungen.createdAt)).limit(200);
}

export async function offeneAnzahl(): Promise<number> {
  const rows = await db.select().from(meldungen).where(eq(meldungen.status, "offen"));
  return rows.length;
}

/** Betreiber antwortet. Damit ist die Meldung erledigt — die Antwort geht an Lukas. */
export async function beantworteMeldung(id: number, antwort: string): Promise<Meldung> {
  const [row] = await db
    .update(meldungen)
    .set({
      status: "erledigt",
      antwort: antwort.trim() || null,
      // gelesen bleibt false: Lukas hat die Antwort noch nicht gesehen.
      gelesen: false,
      erledigtAt: new Date(),
    })
    .where(eq(meldungen.id, id))
    .returning();
  if (!row) throw new Error(`Meldung ${id} existiert nicht.`);
  logger.info({ id }, "Meldung beantwortet");
  return row;
}

/*
 * Antworten, die Lukas noch nicht kennt — und sie danach als gesehen markieren.
 *
 * Ohne diesen Weg waere der Tab eine Sackgasse: Lukas fragt, Betreiber antwortet,
 * und die Antwort kommt nie an. Genau das ist der Unterschied zwischen einem
 * Postfach und einem Beschwerdekasten.
 */
export async function neueAntworten(): Promise<string> {
  const rows = await db
    .select()
    .from(meldungen)
    .where(and(eq(meldungen.status, "erledigt"), eq(meldungen.gelesen, false)))
    .orderBy(desc(meldungen.erledigtAt))
    .limit(10);

  if (rows.length === 0) return "";

  for (const r of rows) {
    await db.update(meldungen).set({ gelesen: true }).where(eq(meldungen.id, r.id));
  }

  return (
    `\n\n{{BETREIBER_GROSS}} HAT AUF DEINE MELDUNGEN GEANTWORTET:\n` +
    rows
      .map(
        (r) =>
          `- "${r.betreff}"\n  Deine Frage: ${r.text.slice(0, 300)}\n` +
          `  Seine Antwort: ${r.antwort?.trim() || "(ohne Text abgehakt)"}`,
      )
      .join("\n") +
    `\nDas ist der Grund, warum du gewartet hast — nimm die Sache jetzt wieder auf.`
  );
}
