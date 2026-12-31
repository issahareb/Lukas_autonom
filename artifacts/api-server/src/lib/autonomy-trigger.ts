// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libAutonomyTriggerMessages as localizedCopy } from "../locales/de";
import { db } from "@workspace/db";
import { goalsTable, approvals, notifications, debugLogTable, autonomyStateTable } from "@workspace/db";
import { and, eq, inArray, isNull, gte, desc } from "drizzle-orm";
import { logger } from "./logger";
import { idleInterval } from "./runtime-settings";

/*
 * Does this autonomous run even have to happen? Up until now, it has been running stubbornly every
 * 30 minutes once any goal was active — up to 48 full agent lane per day, each with soul, tools,
 * memories and multiple laps. A lot of it went into a world where nothing had changed since the last
 * run: the same goals, the same status, the same open permits, and it costs the same prompt every
 * time. This is why BEFORE the expensive run, check if something has moved.The check itself is four
 * small database queries and does not cost a single token. Explicitly NO restriction of his
 * autonomy: if nothing has moved, he still works – only in a quieter beat (basic beat, standard
 * three hours). What's important is the timing of the snapshot: it's taken AFTER the run, because a
 * run itself changes goals and writes a journal — if you take it before, you remove each run from
 * the next one, and you're at 48 again in the day.
 */

let lastRun = 0;
let lastStand: string | null = null;
/** Whether the stored status has already been retrieved from the database. */
let loaded = false;

/** For tests only. */
export function resetTriggers(): void {
  lastRun = 0;
  lastStand = null;
  loaded = false;
}

/*
 * Get the boot from the database — once for each process life. It was previously stored in memory
 * only. It was empty after each restart, and "first run after start" immediately triggered a full
 * agent run. On a day of a dozen deployments, that’s a dozen additional runs, each with full speed
 * and several laps. And it didn't stop there: one run changes goals and writes a journal, so the
 * signature was different after that — and the next regular bar was also running. If the database is
 * not readable, it remains the old behavior: rather run too much once than not at all.
 */
async function loadStand(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const [line] = await db
      .select()
      .from(autonomyStateTable)
      .orderBy(desc(autonomyStateTable.id))
      .limit(1);
    if (line?.letzterLauf) {
      lastRun = new Date(line.letzterLauf).getTime();
      lastStand = line.stand ?? null;
    }
  } catch (err) {
    logger.warn({ err }, "Autonomy status not readable – the next run starts regularly");
  }
}

/**
 * A fingerprint of what influences Lukas' work. If he changes, something has happened that deserves
 * a run.
 */
async function worldview(): Promise<{ signatur: string; teile: Record<string, string> }> {
  const [goals, approvalsValue, notificationsRows] = await Promise.all([
    db.select().from(goalsTable).where(and(eq(goalsTable.status, "active"), isNull(goalsTable.plan), isNull(goalsTable.agent), isNull(goalsTable.schritte))),
    db.select().from(approvals).where(inArray(approvals.status, ["pending", "allowed"])),
    db.select().from(notifications).where(eq(notifications.status, "erledigt")),
  ]);

  const parts = {
    ziele: (goals as any[])
      .map((g) => `${g.id}:${g.progress}:${new Date(g.updatedAt).getTime()}`)
      .sort()
      .join("|"),
    freigaben: (approvalsValue as any[])
      .map((a) => `${a.id}:${a.status}`)
      .sort()
      .join("|"),
    // Answered messages, but not yet read by Lukas: that is exactly what he has been waiting for.
    antworten: (notificationsRows as any[])
      .filter((m) => m.antwort && !m.gelesen)
      .map((m) => String(m.id))
      .sort()
      .join("|"),
  };

  return { signatur: JSON.stringify(parts), teile: parts };
}

/** Are mistakes happening since the last run? Three is no longer a slip. */
async function newError(since: Date): Promise<number> {
  const lines = await db.select().from(debugLogTable).where(gte(debugLogTable.createdAt, since));
  /*
   * Summary by type, not counted. The start of the message is sufficient to distinguish — "SSH to
   * droplet ..." remains the same text, no matter how often it occurs.
   */
  const kinds = new Set(
    (lines as any[]).map((z) => `${z.scope}:${String(z.message ?? "").slice(0, 60)}`),
  );
  return kinds.size;
}

export async function trigger(): Promise<{ starten: boolean; grund: string }> {
  await loadStand();
  const nowValue = Date.now();
  /*
   * The basic clock must not be more peculiar than the heartbeat. The heartbeat is only checked
   * (LUKAS_AUTONOMY_INTERVAL_MIN, autonomy.ts). If the basic clock is below it, it is ineffective:
   * it would be longest if the next time it is looked at at all. And that's what happened when the
   * heartbeat went from 30 to 270 minutes and stopped 180 — a three-hour rule that could never work.
   * So both defaults are 270: it continues to work with no cause at every heartbeat, with cause
   * earlier.
   */
  // Sleep time from the dashboard (or LUKAS_AUTONOMY_MIN_PAUSE_MIN), operation.ts. 0 = only on occasion.
  const baseInterval = idleInterval().minuten * 60 * 1000;

  const { signatur: signature } = await worldview();

  /*
   * No stored status: then run. Earlier this was called "after every restart", because the status
   * was in memory - a deploy immediately triggered a full agent run. Since he is in the database, it
   * is only: really never run, or the worldview was not readable after the last run. In the second
   * case, running is the right answer – then something is wrong anyway, and once too much rather
   * than never again. (An additional check on last run === 0 was short here). It was superfluous:
   * the signature check at the bottom makes the same case, and the counter-test has shown that its
   * removal does not change anything.
   */
  if (lastStand === null) {
    return { starten: true, grund: localizedCopy.grundTriggerNoStoredStatusFirstRun };
  }

  if (signature !== lastStand) {
    return { starten: true, grund: localizedCopy.grundTriggerHasMovedBitGoalsApprovals };
  }

  /*
   * New bugs are a cause — but only DIFFERENT. The droplet was dead for a day, so it created the
   * same bug for every tool, dozens of times, and the threshold of three was broken at any given
   * time. The idle brake was ineffective all day: every 30-minute cycle ran, and every run, when it
   * failed, generated new errors for the next one, a back-up coupling that keeps itself alive, and
   * now counting different types of errors. Thirty times the same is ONE problem, no reason for
   * thirty runs—and if it really is, self-healing takes care of it.
   */
  const error = await newError(new Date(lastRun));
  if (error >= 3) {
    return { starten: true, grund: localizedCopy.grundTriggerVariousNewErrorsSinceLast(`${error}`) };
  }

  if (baseInterval === 0) {
    return { starten: false, grund: localizedCopy.grundTriggerNothingMovesSetOnlyWork };
  }

  if (nowValue - lastRun >= baseInterval) {
    return { starten: true, grund: localizedCopy.grundTriggerBasicClockEvenWithoutReason };
  }

  const restMinutes = Math.ceil((baseInterval - (nowValue - lastRun)) / 60000);
  return {
    starten: false,
    grund: localizedCopy.grundTriggerNothingMovesNextBasicClock(`${restMinutes}`),
  };
}

/**
 * Call after the run — not before it. See the head of the file: otherwise, each run will trigger the
 * next one.
 */
export async function recordRun(): Promise<void> {
  lastRun = Date.now();
  try {
    lastStand = (await worldview()).signatur;
  } catch (err) {
    // Better to run too much once than never again: if the stand remains empty, the next pass starts
    // regulaer.
    logger.warn({ err }, "Worldview not readable after the run");
    lastStand = null;
  }

  /*
   * And keep it permanently down, so that the next reboot doesn't start again from zero. Exactly ONE
   * line that will be continued — the state of now, not its history.
   */
  try {
    const [existing] = await db
      .select()
      .from(autonomyStateTable)
      .orderBy(desc(autonomyStateTable.id))
      .limit(1);
    const valuesValue = { letzterLauf: new Date(lastRun), stand: lastStand, updatedAt: new Date() };
    if (existing) {
      await db.update(autonomyStateTable).set(valuesValue).where(eq(autonomyStateTable.id, existing.id));
    } else {
      await db.insert(autonomyStateTable).values(valuesValue);
    }
  } catch (err) {
    logger.warn({ err }, "Autonomy status not storable");
  }
}

// Preserve the existing module API for consumers.
export { resetTriggers as anlassZuruecksetzen };
export { trigger as anlass };
export { recordRun as laufNotiert };
