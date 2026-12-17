// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Dauerauftraege: Betreiber sagt einmal "werktags um 8:30 den Posteingang sichten",
 * Lukas tut es dann von selbst. Gespeichert in lukas_dauerauftraege.
 *
 * Wie Rueckrufe sind das ausdrueckliche Auftraege des Besitzers, keine
 * Eigeninitiative: sie laufen deshalb auch bei LUKAS_BACKGROUND_PAUSED. Not-Stopp
 * und eine gescheiterte Startpruefung halten sie aber an, ebenso das Tagesbudget.
 * Eingeplant wird unter Sperre (FOR UPDATE SKIP LOCKED): auch zwei Prozesse
 * fuehren denselben Termin nur einmal aus.
 */
import { pool } from "@workspace/db";
import { logger } from "./logger";
import { selbststartGesperrt } from "./notstopp-zustand";
import { naechsterLauf, pruefePlan, planText, type Plan } from "./zeitplan-rechnung";

export type Dauerauftrag = { id: number; titel: string; auftrag: string; plan: Plan; zeitzone: string; aktiv: boolean; naechster_lauf: Date; letzter_lauf: Date | null; letzter_status: string };

export async function legeDauerauftragAn(input: { titel: unknown; auftrag: unknown; plan: unknown; zeitzone?: unknown }) {
  const titel = String(input.titel ?? "").trim().slice(0, 120);
  const auftrag = String(input.auftrag ?? "").trim().slice(0, 2000);
  if (!titel || !auftrag) throw new RangeError("titel und auftrag erforderlich.");
  const zeitzone = typeof input.zeitzone === "string" && input.zeitzone ? input.zeitzone : "Europe/Berlin";
  const plan = pruefePlan(input.plan, zeitzone);
  const naechster = naechsterLauf(plan, zeitzone);
  const { rows } = await pool.query<Dauerauftrag>(`INSERT INTO lukas_dauerauftraege(titel, auftrag, plan, zeitzone, naechster_lauf)
    VALUES ($1,$2,$3,$4,$5) RETURNING *`, [titel, auftrag, JSON.stringify(plan), zeitzone, naechster]);
  return { ...rows[0], text: `${planText(plan, zeitzone)}, nächster Lauf ${naechster.toLocaleString("de-DE", { timeZone: zeitzone })}` };
}

export async function listeDauerauftraege() {
  const { rows } = await pool.query<Dauerauftrag>("SELECT * FROM lukas_dauerauftraege ORDER BY aktiv DESC, naechster_lauf LIMIT 100");
  return rows.map(r => ({ ...r, planText: planText(r.plan, r.zeitzone) }));
}

export async function setzeDauerauftragAktiv(id: number, aktiv: boolean): Promise<boolean> {
  const { rows } = await pool.query<Dauerauftrag>("SELECT * FROM lukas_dauerauftraege WHERE id=$1", [id]);
  if (!rows[0]) return false;
  // Beim Wiedereinschalten ab jetzt planen, keine aufgestauten Termine nachholen.
  await pool.query("UPDATE lukas_dauerauftraege SET aktiv=$2, naechster_lauf=$3 WHERE id=$1",
    [id, aktiv, aktiv ? naechsterLauf(rows[0].plan, rows[0].zeitzone) : rows[0].naechster_lauf]);
  return true;
}

/** Holt hoechstens einen faelligen Auftrag und plant ihn sofort weiter (vor der Ausfuehrung). */
export async function nimmFaelligen(): Promise<Dauerauftrag | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<Dauerauftrag>(`SELECT * FROM lukas_dauerauftraege
      WHERE aktiv AND naechster_lauf <= now() ORDER BY naechster_lauf FOR UPDATE SKIP LOCKED LIMIT 1`);
    const r = rows[0];
    if (!r) { await client.query("COMMIT"); return null; }
    // Verpasste Termine (Server war aus) nicht alle nachholen: einmal laufen, dann ab jetzt weiter.
    await client.query("UPDATE lukas_dauerauftraege SET naechster_lauf=$2, letzter_lauf=now(), letzter_status='laeuft' WHERE id=$1",
      [r.id, naechsterLauf(r.plan, r.zeitzone)]);
    await client.query("COMMIT");
    return r;
  } catch (err) { await client.query("ROLLBACK").catch(() => {}); throw err; }
  finally { client.release(); }
}

export async function fuehreDauerauftraegeAus(ausfuehren: (a: Dauerauftrag) => Promise<string>): Promise<number> {
  if (selbststartGesperrt()) return 0;
  const a = await nimmFaelligen();
  if (!a) return 0;
  let status: string;
  try { status = (await ausfuehren(a)).trim().slice(0, 1500) || "Lauf ohne Ergebnis"; }
  catch (err) { status = `Fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`.slice(0, 500); }
  await pool.query("UPDATE lukas_dauerauftraege SET letzter_status=$2 WHERE id=$1", [a.id, status]);
  await pool.query("INSERT INTO lukas_meldungen(betreff, text, dringend) VALUES ($1,$2,false)", [`Dauerauftrag: ${a.titel}`, status]);
  return 1;
}

let timer: ReturnType<typeof setInterval> | undefined;
let laeuft = false;
export function starteZeitplan(): void {
  if (timer) return;
  const tick = () => {
    if (laeuft) return;
    laeuft = true;
    void (async () => {
      const [{ runLukasTurn }, { mitSperre }, { budgetTor }] = await Promise.all([import("./lukas-brain"), import("./lauf-sperre"), import("./tagesbudget")]);
      if (!(await budgetTor({ istBetreiber: false })).weiter) return;
      await mitSperre("dauerauftrag", () => fuehreDauerauftraegeAus(a => runLukasTurn({
        quelle: "autonomie", progressKey: "dauerauftrag",
        history: [{ role: "user", content: `DAUERAUFTRAG von {{BETREIBER}} (${planText(a.plan, a.zeitzone)}): ${a.titel}\n\n${a.auftrag}\n\nErledige ihn jetzt und berichte knapp und ehrlich, was du getan hast.` }],
        userText: a.auftrag, ohneZieleUndTagebuch: true,
      })));
    })().catch(err => logger.warn({ err: err instanceof Error ? err.message : "unbekannt" }, "Dauerauftrag fehlgeschlagen"))
      .finally(() => { laeuft = false; });
  };
  timer = setInterval(tick, 60_000);
  timer.unref();
  logger.info("Daueraufträge aktiv (Takt 60 s)");
}
export function stopZeitplan(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}
