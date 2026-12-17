// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * TAGESBERICHT — was die Agenten gestern getan haben, in einer kurzen Übersicht.
 *
 * Die Idee kommt aus einem Leserkommentar: Vertrauen bleibt im Gleichgewicht,
 * wenn man jeden Tag kurz sieht, was passiert ist — nicht nur die Ausnahmen.
 * Das wird umso wichtiger, je mehr Lukas ohne Freigabe darf.
 *
 * Der Bericht besteht nur aus Datenbankzeilen: Aktionsbuch, Freigaben,
 * Gespräche in Chat und Telefon, Funde der Faktenprüfung, Modellaufrufe.
 * Kein Modell fasst hier zusammen — eine Zusammenfassung der Zusammenfassung
 * wäre genau die Art plausibler, aber falscher Text, um die es geht.
 *
 * Zustellung: als Meldung im Dashboard, optional zusätzlich per Mail an eine
 * FEST konfigurierte Adresse (LUKAS_TAGESBERICHT_EMAIL). Erzeugt wird er
 * einmal je Tag ab LUKAS_TAGESBERICHT_STUNDE (Standard 7 Uhr deutscher Zeit)
 * für den Vortag. LUKAS_TAGESBERICHT=aus schaltet ihn ab.
 */
import { pool } from "@workspace/db";
import { logger } from "./logger";
import type { Fund } from "./faktenpruefung";

const ZONE = "Europe/Berlin";

/** Datum (YYYY-MM-DD) in deutscher Zeit, relativ zu jetzt. */
export function tagInDeutschland(jetzt = new Date(), versatzTage = 0): string {
  const d = new Date(jetzt.getTime() + versatzTage * 86_400_000);
  return d.toLocaleDateString("sv-SE", { timeZone: ZONE });
}

export function stundeInDeutschland(jetzt = new Date()): number {
  return Number(jetzt.toLocaleString("en-GB", { timeZone: ZONE, hour: "2-digit", hour12: false }));
}

/* ── Erfassen ─────────────────────────────────────────────────────────── */

/** Eine Antwort an Kunden ohne Freigabe. Nur der Zähler, kein Inhalt. Fehler stören das Gespräch nie. */
export function zaehleAntwort(kanal: "web"): void {
  void pool.query(
    `INSERT INTO lukas_kanal_antworten (tag, kanal, antworten) VALUES ((now() AT TIME ZONE '${ZONE}')::date, $1, 1)
     ON CONFLICT (tag, kanal) DO UPDATE SET antworten = lukas_kanal_antworten.antworten + 1`,
    [kanal],
  ).catch((err) => logger.warn({ err }, "Antwortzähler nicht gespeichert"));
}

export function merkeFund(kanal: "web" | "telefon", fund: Fund, ersetzt: boolean): void {
  logger.warn({ kanal, fehlend: fund.fehlend, ersetzt }, "Faktenprüfung: Zahl ohne Quelle");
  void pool.query(
    "INSERT INTO lukas_faktenpruefung (kanal, satz, fehlend, ersetzt) VALUES ($1, $2, $3, $4)",
    [kanal, fund.satz.slice(0, 600), fund.fehlend.join(", ").slice(0, 200), ersetzt],
  ).catch((err) => logger.warn({ err }, "Fund der Faktenprüfung nicht gespeichert"));
}

/* ── Bericht ──────────────────────────────────────────────────────────── */

type Q = { query: (sql: string, args?: unknown[]) => Promise<{ rows: any[] }> };

const kurz = (s: string, n: number) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
};

/** Zeitraum eines deutschen Kalendertags als SQL-Bedingung auf eine Spalte. */
const amTag = (spalte: string) => `(${spalte} AT TIME ZONE '${ZONE}')::date = $1::date`;

export async function erstelleTagesbericht(tag: string, q: Q = pool): Promise<string> {
  const [aktionen, freigaben, offen, web, anrufe, anfragen, funde, aufrufe] = await Promise.all([
    q.query(`SELECT werkzeug, status, ergebnis FROM lukas_aktionen WHERE ${amTag("created_at AT TIME ZONE 'UTC'")} ORDER BY id`, [tag]),
    q.query(`SELECT tool, status, arguments_preview FROM lukas_approvals WHERE ${amTag("created_at")} ORDER BY id`, [tag]),
    q.query(`SELECT count(*)::int n FROM lukas_approvals WHERE status='pending' AND expires_at > now()`),
    q.query(`SELECT coalesce(sum(antworten),0)::int n FROM lukas_kanal_antworten WHERE tag=$1::date AND kanal='web'`, [tag]),
    q.query(`SELECT richtung, count(*)::int n FROM lukas_telefon_anrufe WHERE ${amTag("created_at")} GROUP BY richtung`, [tag]),
    q.query(`SELECT count(*)::int n FROM lukas_telefon_anfragen WHERE ${amTag("created_at")}`, [tag]),
    q.query(`SELECT kanal, satz, fehlend, ersetzt FROM lukas_faktenpruefung WHERE ${amTag("created_at")} ORDER BY id`, [tag]),
    q.query(`SELECT count(*)::int n, coalesce(sum(eingabe),0)::bigint ein, coalesce(sum(ausgabe),0)::bigint aus
             FROM lukas_verbrauch_aufrufe WHERE ${amTag("gestartet_at")}`, [tag]),
  ]);

  const zeilen: string[] = [];
  const nachStatus = (rows: { status: string }[]) => {
    const z = new Map<string, number>();
    for (const r of rows) z.set(r.status, (z.get(r.status) ?? 0) + 1);
    return [...z].map(([s, n]) => `${n} ${s}`).join(", ");
  };

  // Was nach außen ging oder gehen sollte.
  zeilen.push(`AKTIONEN MIT WIRKUNG NACH AUSSEN: ${aktionen.rows.length || "keine"}${aktionen.rows.length ? " (" + nachStatus(aktionen.rows) + ")" : ""}`);
  for (const a of aktionen.rows.slice(0, 15)) zeilen.push(`  - ${a.werkzeug}: ${a.status}${a.ergebnis ? " — " + kurz(a.ergebnis, 120) : ""}`);
  if (aktionen.rows.length > 15) zeilen.push(`  … und ${aktionen.rows.length - 15} weitere`);
  const unklar = aktionen.rows.filter((a) => a.status === "unklar").length;
  if (unklar) zeilen.push(`  ! ${unklar} mit unklarem Ausgang: bitte im Dashboard unter Aktionen klären.`);

  zeilen.push("");
  zeilen.push(`FREIGABEN: ${freigaben.rows.length ? nachStatus(freigaben.rows) : "keine angefragt"}; jetzt offen: ${offen.rows[0].n}`);
  for (const f of freigaben.rows.slice(0, 10)) zeilen.push(`  - ${f.tool} (${f.status}): ${kurz(f.arguments_preview, 100)}`);

  // Was ohne Freigabe mit Kunden gesprochen wurde.
  zeilen.push("");
  const anrufZahl = (r: string) => anrufe.rows.find((x) => x.richtung === r)?.n ?? 0;
  zeilen.push(`OHNE FREIGABE MIT KUNDEN: ${web.rows[0].n} Antworten im Website-Chat, ` +
    `${anrufZahl("eingehend")} eingehende und ${anrufZahl("ausgehend")} ausgehende Anrufe, ${anfragen.rows[0].n} aufgenommene Telefonanfragen.`);
  const ersetzt = funde.rows.filter((f) => f.ersetzt);
  const gesprochen = funde.rows.filter((f) => !f.ersetzt);
  zeilen.push(`FAKTENPRÜFUNG: ${funde.rows.length ? `${ersetzt.length} Sätze im Chat abgefangen, ${gesprochen.length} am Telefon gesagt` : "keine Zahl ohne Quelle"}`);
  for (const f of gesprochen.slice(0, 8)) zeilen.push(`  ! Telefon, bitte nachprüfen: „${kurz(f.satz, 160)}“ (ohne Quelle: ${f.fehlend})`);
  for (const f of ersetzt.slice(0, 5)) zeilen.push(`  - Chat, nicht gesendet: „${kurz(f.satz, 160)}“ (ohne Quelle: ${f.fehlend})`);

  zeilen.push("");
  const a = aufrufe.rows[0];
  zeilen.push(`MODELLAUFRUFE: ${a.n} (${Number(a.ein).toLocaleString("de-DE")} Token rein, ${Number(a.aus).toLocaleString("de-DE")} raus)`);

  const [j, m, d] = tag.split("-");
  return `Tagesbericht für ${d}.${m}.${j}\n\n${zeilen.join("\n")}\n\nErzeugt aus der Datenbank, ohne Modell. Details im Dashboard.`;
}

/*
 * Einmal je Tag. Der Primärschlüssel auf dem Tag ist die Sperre: laufen zwei
 * Instanzen, gewinnt genau ein INSERT, und nur diese meldet und mailt.
 */
export async function tagesberichtFaellig(jetzt = new Date(), q: Q = pool,
  mail?: (to: string, subject: string, body: string) => Promise<unknown>): Promise<string | null> {
  if (stundeInDeutschland(jetzt) < Number(process.env.LUKAS_TAGESBERICHT_STUNDE ?? 7)) return null;
  const tag = tagInDeutschland(jetzt, -1);
  const vorhanden = await q.query("SELECT 1 FROM lukas_tagesberichte WHERE tag=$1::date", [tag]);
  if (vorhanden.rows.length) return null;
  const text = await erstelleTagesbericht(tag, q);
  const neu = await q.query(
    "INSERT INTO lukas_tagesberichte (tag, text) VALUES ($1::date, $2) ON CONFLICT (tag) DO NOTHING RETURNING tag",
    [tag, text],
  );
  if (!neu.rows.length) return null;
  const [j, m, d] = tag.split("-");
  await q.query("INSERT INTO lukas_meldungen (betreff, text, dringend) VALUES ($1, $2, false)", [`Tagesbericht ${d}.${m}.${j}`, text]);
  const an = process.env.LUKAS_TAGESBERICHT_EMAIL?.trim();
  if (an && mail) {
    await mail(an, `Lukas: Tagesbericht ${d}.${m}.${j}`, text).catch((err) => logger.warn({ err }, "Tagesbericht-Mail fehlgeschlagen"));
  }
  logger.info({ tag }, "Tagesbericht erstellt");
  return text;
}

let timer: NodeJS.Timeout | undefined;
export function starteTagesbericht(): void {
  if (timer || (process.env.LUKAS_TAGESBERICHT ?? "").trim().toLowerCase() === "aus") return;
  const tick = () => void import("./email")
    .then(({ sendEmail }) => tagesberichtFaellig(new Date(), pool, sendEmail))
    .catch((err) => logger.warn({ err }, "Tagesbericht fehlgeschlagen"));
  timer = setInterval(tick, 15 * 60_000);
  timer.unref();
  setTimeout(tick, 30_000).unref();
}
export function stoppeTagesbericht(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}
