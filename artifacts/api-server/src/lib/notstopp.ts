// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Globaler Not-Stopp: dauerhaft in der Datenbank, schnell im Speicher.
 *
 * Bisher gab es zum Anhalten nur zwei Wege: eine Umgebungsvariable (wirkt erst
 * nach einem Neustart) und den Stopp-Wunsch einer einzelnen Unterhaltung (nur
 * im Speicher, nach einem Deploy vergessen). Beides reicht nicht, wenn etwas
 * schieflaeuft und JETZT alles stehen soll.
 *
 * Der Schalter liegt in lukas_notstopp und wird beim Start sowie alle 15
 * Sekunden abgeglichen; das Setzen ueber die API wirkt in diesem Prozess
 * sofort. Gefragt wird synchron ueber lib/notstopp-zustand.ts.
 *
 * Ist die Datenbank beim Abgleich nicht erreichbar, bleibt der zuletzt
 * bekannte Zustand stehen. Ein aktiver Not-Stopp wird also nie durch einen
 * Datenbankfehler aufgehoben.
 */
import { db, notstoppTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { logger } from "./logger";
import { setzeNotstoppZustand, notstoppAktiv, notstoppGrund } from "./notstopp-zustand";
import { sendeEreignis } from "./instanz-bus";

export type NotstoppStand = { aktiv: boolean; grund: string; geaendertAt: string | null };

export async function ladeNotstopp(): Promise<NotstoppStand> {
  const [row] = await db.select().from(notstoppTable).where(eq(notstoppTable.id, 1)).limit(1);
  setzeNotstoppZustand(row?.aktiv ?? false, row?.grund ?? "");
  return { aktiv: row?.aktiv ?? false, grund: row?.grund ?? "", geaendertAt: row?.geaendertAt?.toISOString() ?? null };
}

export async function setzeNotstopp(aktiv: boolean, grund = ""): Promise<NotstoppStand> {
  const text = aktiv ? grund.trim().slice(0, 500) : "";
  const jetzt = new Date();
  await db.insert(notstoppTable).values({ id: 1, aktiv, grund: text, geaendertAt: jetzt })
    .onConflictDoUpdate({ target: notstoppTable.id, set: { aktiv, grund: text, geaendertAt: jetzt } });
  setzeNotstoppZustand(aktiv, text);
  // Alle anderen Instanzen sofort, nicht erst beim naechsten 15-Sekunden-Abgleich.
  void sendeEreignis({ art: "notstopp" });
  logger.warn({ aktiv }, aktiv ? "NOT-STOPP gesetzt" : "Not-Stopp aufgehoben");
  return { aktiv, grund: text, geaendertAt: jetzt.toISOString() };
}

export function notstoppStand(): Omit<NotstoppStand, "geaendertAt"> {
  return { aktiv: notstoppAktiv(), grund: notstoppGrund() };
}

let timer: ReturnType<typeof setInterval> | undefined;
export function starteNotstoppAbgleich(): void {
  if (timer) return;
  const abgleich = () => ladeNotstopp().catch(() => logger.warn("Not-Stopp-Abgleich fehlgeschlagen; letzter Stand bleibt"));
  void abgleich();
  timer = setInterval(abgleich, 15_000);
  timer.unref();
}
