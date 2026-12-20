// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libRunRecoveryMessages as localizedCopy } from "../locales/de";
import { db } from "@workspace/db";
import { episodesTable, laufSchritteTable as runStepsTable } from "@workspace/db";
import { and, asc, eq, inArray, isNull, lt } from "drizzle-orm";
import { logger } from "./logger";

// Recovery runs under the autonomy lock. The age threshold also protects
// work still finishing in a previous process during a rolling restart.
const MAX_DURATION_MS =
  Number(process.env.LUKAS_LAUF_HOECHSTDAUER_MIN ?? 30) * 60 * 1000;

// Keep database and wire keys stable for saved episodes and existing clients.
export type InterruptedRun = {
  id: number;
  begonnen: Date;

  minuten: number;

  schritte?: {
    schritt?: number;
    werkzeug: string;
    ok: boolean;
    kurz: string;
  }[];
};

// A tool may have completed externally. Propagate storage failures through
// the batch, stopping further writes without replaying the tool.
export async function recordCheckpoint(
  episode: number,
  step: number,
  tool: string,
  ok: boolean,
  result: unknown,
): Promise<void> {
  try {
    const excerpt = (
      typeof result === "string" ? result : JSON.stringify(result ?? "")
    )
      .replace(/\s+/g, " ")
      .slice(0, 200);
    await db
      .insert(runStepsTable)
      .values({ episode, schritt: step, werkzeug: tool, ok, kurz: excerpt });
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : "unbekannt" },
      "Checkpoint not stored",
    );
    throw new Error(
      localizedCopy.recordCheckpointCheckpointStepMissingCheckAction(`${step}`, `${tool}`),
    );
  }
}

export async function closeInterruptedRuns(): Promise<InterruptedRun[]> {
  const cutoff = new Date(Date.now() - MAX_DURATION_MS);

  try {
    const openRuns = await db
      .select()
      .from(episodesTable)
      .where(
        and(
          eq(episodesTable.kind, "autonomer_lauf"),
          isNull(episodesTable.endedAt),
          lt(episodesTable.startedAt, cutoff),
        ),
      );

    if (openRuns.length === 0) return [];

    const interrupted: InterruptedRun[] = [];
    for (const e of openRuns) {
      const minutes = Math.round((Date.now() - e.startedAt.getTime()) / 60000);

      const closed = await db
        .update(episodesTable)
        .set({
          endedAt: new Date(),
          summary:
            localizedCopy.whereCancelledSinceStartBeforeMinutes(`${minutes}`) +
            localizedCopy.whereCheckpointsMayIncomplete +
            localizedCopy.whereActualEffectMustCheckedTarget,
        })
        .where(and(eq(episodesTable.id, e.id), isNull(episodesTable.endedAt)))
        .returning({ id: episodesTable.id });
      if (!closed.length) continue;
      interrupted.push({ id: e.id, begonnen: e.startedAt, minuten: minutes });
    }

    if (!interrupted.length) return [];
    try {
      const checkpoints = await db
        .select()
        .from(runStepsTable)
        .where(
          inArray(
            runStepsTable.episode,
            interrupted.map((a) => a.id),
          ),
        )
        .orderBy(asc(runStepsTable.schritt))
        .limit(400);
      for (const a of interrupted)
        a.schritte = checkpoints.filter((s) => s.episode === a.id).slice(-15);
    } catch {
      /* Missing steps still warrant a general warning. */
    }

    logger.warn(
      { anzahl: interrupted.length, ids: interrupted.map((a) => a.id) },
      "Demolished Autonomous Runs Found and Completed",
    );
    return interrupted;
  } catch (err) {
    // No interruption: the start must not fail.
    logger.warn({ err }, "Cracked runs not testable — skipped");
    return [];
  }
}

// Schedule a single follow-up after the newest unfinished episode ages
// out, with one minute of slack. Called before starting any new turn.
export async function delayUntilRecoveryCheck(
  now = Date.now(),
): Promise<number | null> {
  try {
    const openRuns = await db
      .select()
      .from(episodesTable)
      .where(
        and(
          eq(episodesTable.kind, "autonomer_lauf"),
          isNull(episodesTable.endedAt),
        ),
      );
    if (openRuns.length === 0) return null;
    const latest = Math.max(
      ...openRuns.map((e) => new Date(e.startedAt).getTime()),
    );
    return Math.max(0, latest + MAX_DURATION_MS + 60_000 - now);
  } catch (err) {
    logger.warn(
      { err },
      "Open runs not testable — no verification planned",
    );
    return null;
  }
}

export function recoveryNotice(interrupted: InterruptedRun[]): string | null {
  if (interrupted.length === 0) return null;

  const starts = interrupted
    .map(
      (a) =>
        localizedCopy.joinStartsBeforeMin(`${a.begonnen.toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" })}`, `${a.minuten}`),
    )
    .join(", ");

  return (
    localizedCopy.recoveryNoticeAttentionInterruptedWork +
    `${interrupted.length === 1 ? localizedCopy.recoveryNoticeEarlierRunWas : localizedCopy.recoveryNoticePreviousRunsWere(`${interrupted.length}`)} ` +
    localizedCopy.recoveryNoticeFoundWithoutDocumentedClosure(`${starts}`) +
    (interrupted.some((a) => a.schritte?.length)
      ? localizedCopy.recoveryNoticeWhatStepsHaveAlreadyBeen
      : localizedCopy.recoveryNoticeThereAreNoCheckpointsThese) +
    localizedCopy.verifyPreviousWork +
    localizedCopy.recoveryNoticeThingItselfFileRepositoryMailbox +
    localizedCopy.recoveryNoticeRepeatNothingBlindlyExternalEffects +
    localizedCopy.recoveryNoticeWorseThanOnceTooLate +
    localizedCopy.recordProgress +
    `weniger kostet.` +
    formatCheckpoints(interrupted)
  );
}

export function formatCheckpoints(interrupted: InterruptedRun[]): string {
  const lines = interrupted.flatMap((a) =>
    (a.schritte ?? []).map(
      (s, i) =>
        `  - Lauf #${a.id}, Schritt ${s.schritt ?? i + 1}: ${s.werkzeug} ${s.ok ? "ok" : "FEHLER"}${s.kurz ? ` — ${s.kurz}` : ""}`,
    ),
  );
  return lines.length
    ? localizedCopy.formatCheckpointsKnownStepsBeforeDemolitionCheckpoints(`${lines.join("\n")}`)
    : "";
}
