// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Global emergency stop: permanently in the database, fast in memory. Until now, there were only two
 * ways to stop: an environment variable (acts only after a restart) and the stop wish of a single
 * conversation (only in memory, forgotten after a deploy). Both are not enough if something goes
 * wrong and everything should be stopped NOW. The switch is in lukas_notstop and is matched at start
 * and every 15 seconds; the setting via the API is immediately effective in this process. If the
 * database is not reachable during the matching, the last known state remains, and an active
 * emergency stop is thus never cancelled by a database error.
 */
import { db, notstoppTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { logger } from "./logger";
import { setzeNotstoppZustand, notstoppAktiv, notstoppGrund } from "./emergency-stop-state";
import { sendeEreignis } from "./instance-bus";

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
  // All other instances immediately, not just the next 15-second match.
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
  const abgleich = () => ladeNotstopp().catch(() => logger.warn("Not stop adjustment failed; last state remains"));
  void abgleich();
  timer = setInterval(abgleich, 15_000);
  timer.unref();
}
