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
import { activeChats,db, emergencyStopTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { logger } from "./logger";
import { setEmergencyStopState, emergencyStopActive, emergencyStopReason } from "./emergency-stop-state";
import { sendEvent } from "./instance-bus";

export type EmergencyStopState = { aktiv: boolean; grund: string; geaendertAt: string | null };

export async function loadEmergencyStop(): Promise<EmergencyStopState> {
  const [row] = await db.select().from(emergencyStopTable).where(eq(emergencyStopTable.id, 1)).limit(1);
  setEmergencyStopState(row?.aktiv ?? false, row?.grund ?? "");
  return { aktiv: row?.aktiv ?? false, grund: row?.grund ?? "", geaendertAt: row?.geaendertAt?.toISOString() ?? null };
}

export async function setEmergencyStop(active: boolean, reason = ""): Promise<EmergencyStopState> {
  const text = active ? reason.trim().slice(0, 500) : "";
  const now = new Date();
  await db.insert(emergencyStopTable).values({ id: 1, aktiv: active, grund: text, geaendertAt: now })
    .onConflictDoUpdate({ target: emergencyStopTable.id, set: { aktiv: active, grund: text, geaendertAt: now } });
  setEmergencyStopState(active, text);
  // All other instances immediately, not just the next 15-second match.
  void sendEvent({ art: "notstopp" });
  if(active)await db.update(activeChats).set({cancelled:true});
  logger.warn({ aktiv: active }, active ? "NOT-STOPP gesetzt" : "Not-Stopp aufgehoben");
  return { aktiv: active, grund: text, geaendertAt: now.toISOString() };
}

export function emergencyStopState(): Omit<EmergencyStopState, "geaendertAt"> {
  return { aktiv: emergencyStopActive(), grund: emergencyStopReason() };
}

let timer: ReturnType<typeof setInterval> | undefined;
export function startEmergencyStopSync(): void {
  if (timer) return;
  const comparison = () => loadEmergencyStop().catch(() => logger.warn("Not stop adjustment failed; last state remains"));
  void comparison();
  timer = setInterval(comparison, 15_000);
  timer.unref();
}

// Preserve the existing module API for consumers.
export type { EmergencyStopState as NotstoppStand };
export { loadEmergencyStop as ladeNotstopp };
export { setEmergencyStop as setzeNotstopp };
export { emergencyStopState as notstoppStand };
export { startEmergencyStopSync as starteNotstoppAbgleich };
