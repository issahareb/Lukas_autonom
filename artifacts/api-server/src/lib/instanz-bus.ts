// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Mehrere Instanzen, ein Lukas (Roadmap OPS-01/OPS-02).
 *
 * VORHER galt stillschweigend: es gibt genau einen Prozess. Ein Stopp fuer
 * eine Unterhaltung lag nur im Speicher der Instanz, die die Anfrage bekam —
 * lief der Zug auf einer anderen, lief er weiter. Der Not-Stopp kam ueber den
 * 15-Sekunden-Abgleich an, also bis zu 15 Sekunden zu spaet.
 *
 * JETZT schickt jede Instanz solche Ereignisse ueber Postgres NOTIFY an alle
 * anderen. Kein zusaetzlicher Dienst (Redis o. ae.): die Datenbank ist ohnehin
 * da, und LISTEN/NOTIFY ist transaktionssicher und billig.
 *
 * WAS ES NICHT ERSETZT. Der 15-Sekunden-Abgleich des Not-Stopps bleibt: faellt
 * die Benachrichtigung aus (Verbindungsabriss), greift er weiterhin. Der Bus
 * beschleunigt, er ist nie der einzige Weg.
 *
 * ROLLEN. LUKAS_ROLLE=web startet keine Hintergrundarbeit (Autonomie,
 * Konsolidierung, Dauerauftraege, Rueckrufe …), LUKAS_ROLLE=worker schon.
 * Ohne Angabe ("alles") macht eine Instanz beides — wie bisher. Doppelte
 * Laeufe verhindern ohnehin die Advisory-Locks in lauf-sperre.ts.
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { logger } from "./logger";

export const KANAL = "lukas_ereignis";
export const INSTANZ_ID = randomUUID();

export type Rolle = "alles" | "web" | "worker";
export function lukasRolle(env: NodeJS.ProcessEnv = process.env): Rolle {
  const r = String(env.LUKAS_ROLLE ?? "").trim().toLowerCase();
  return r === "web" || r === "worker" ? r : "alles";
}
/** Laeuft Hintergrundarbeit in dieser Instanz? */
export function hintergrundHier(env: NodeJS.ProcessEnv = process.env): boolean {
  return lukasRolle(env) !== "web";
}

export type Ereignis =
  | { art: "notstopp" }
  | { art: "stopp"; conversationId: number };

type Umschlag = Ereignis & { von: string };

/** Nur bekannte, wohlgeformte Ereignisse; alles andere wird verworfen. */
export function leseUmschlag(roh: string | undefined): Umschlag | null {
  if (!roh || roh.length > 2000) return null;
  try {
    const j = JSON.parse(roh) as Record<string, unknown>;
    if (typeof j.von !== "string") return null;
    if (j.art === "notstopp") return { art: "notstopp", von: j.von };
    if (j.art === "stopp" && Number.isInteger(j.conversationId) && (j.conversationId as number) > 0)
      return { art: "stopp", conversationId: j.conversationId as number, von: j.von };
  } catch { /* verworfen */ }
  return null;
}

let sender: pg.Pool | null = null;
function senderPool(): pg.Pool | null {
  if (!process.env.DATABASE_URL) return null;
  if (!sender) {
    // allowExitOnIdle: ein Not-Stopp-Signal darf den Prozess nicht am Leben
    // halten. Der Fehler-Listener faengt eine im Leerlauf beendete Verbindung
    // ab (DB-Neustart, Failover); ohne ihn stuerzt der ganze Prozess.
    sender = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1, idleTimeoutMillis: 30_000, allowExitOnIdle: true });
    sender.on("error", (err) => logger.warn({ err }, "Instanz-Bus: Sendeverbindung im Leerlauf verloren"));
  }
  return sender;
}

/** An alle anderen Instanzen. Darf nie werfen: lokal ist die Wirkung schon da. */
export async function sendeEreignis(e: Ereignis): Promise<void> {
  const p = senderPool();
  if (!p) return;
  try { await p.query("SELECT pg_notify($1, $2)", [KANAL, JSON.stringify({ ...e, von: INSTANZ_ID })]); }
  catch (err) { logger.warn({ err, art: e.art }, "Instanz-Ereignis nicht gesendet"); }
}

export type Empfaenger = { notstopp: () => unknown; stopp: (conversationId: number) => unknown };

let hoerer: pg.Client | null = null;
let aktiv = false;
let wiederTimer: ReturnType<typeof setTimeout> | undefined;

export function starteInstanzBus(empfang: Empfaenger, wartezeitMs = 5_000): void {
  if (aktiv || !process.env.DATABASE_URL) return;
  aktiv = true;
  const verbinde = async (): Promise<void> => {
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL, keepAlive: true, connectionTimeoutMillis: 10_000 });
    const neu = () => {
      if (hoerer === c) hoerer = null;
      c.end().catch(() => {});
      if (aktiv && !wiederTimer) wiederTimer = setTimeout(() => { wiederTimer = undefined; void verbinde(); }, wartezeitMs);
    };
    c.on("error", (err) => { logger.warn({ err }, "Instanz-Bus: Verbindung verloren, verbinde neu"); neu(); });
    c.on("end", () => { if (hoerer === c) neu(); });
    c.on("notification", (n) => {
      if (n.channel !== KANAL) return;
      const u = leseUmschlag(n.payload);
      if (!u || u.von === INSTANZ_ID) return;
      try {
        if (u.art === "notstopp") void Promise.resolve(empfang.notstopp()).catch(() => {});
        else empfang.stopp(u.conversationId);
      } catch (err) { logger.warn({ err, art: u.art }, "Instanz-Ereignis nicht verarbeitet"); }
    });
    try {
      await c.connect();
      await c.query(`LISTEN ${KANAL}`);
      if (!aktiv) { await c.end(); return; }
      hoerer = c;
      logger.info({ instanz: INSTANZ_ID.slice(0, 8), rolle: lukasRolle() }, "Instanz-Bus verbunden");
    } catch (err) {
      logger.warn({ err }, "Instanz-Bus: keine Verbindung, neuer Versuch folgt");
      neu();
    }
  };
  void verbinde();
}

export async function stoppeInstanzBus(): Promise<void> {
  aktiv = false;
  if (wiederTimer) clearTimeout(wiederTimer);
  wiederTimer = undefined;
  const c = hoerer; hoerer = null;
  await c?.end().catch(() => {});
  const s = sender; sender = null;
  await s?.end().catch(() => {});
}

/** Fuer Diagnose und Tests. */
export function instanzBusVerbunden(): boolean { return hoerer !== null; }
