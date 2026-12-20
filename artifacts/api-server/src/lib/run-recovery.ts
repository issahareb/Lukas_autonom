// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { db } from "@workspace/db";
import { episodesTable, laufSchritteTable } from "@workspace/db";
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
      .insert(laufSchritteTable)
      .values({ episode, schritt: step, werkzeug: tool, ok, kurz: excerpt });
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : "unbekannt" },
      "Checkpoint nicht gespeichert",
    );
    throw new Error(
      `Checkpoint für Schritt ${step} (${tool}) fehlt. Vor einer Wiederholung den Aktionsstatus prüfen.`,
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
            `Abgebrochen: Seit dem Start vor ${minutes} Minuten fehlt ein Abschluss. ` +
            `Die Checkpoints können unvollständig sein. ` +
            `Die tatsächliche Wirkung muss am Ziel nachgesehen werden.`,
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
        .from(laufSchritteTable)
        .where(
          inArray(
            laufSchritteTable.episode,
            interrupted.map((a) => a.id),
          ),
        )
        .orderBy(asc(laufSchritteTable.schritt))
        .limit(400);
      for (const a of interrupted)
        a.schritte = checkpoints.filter((s) => s.episode === a.id).slice(-15);
    } catch {
      /* Missing steps still warrant a general warning. */
    }

    logger.warn(
      { anzahl: interrupted.length, ids: interrupted.map((a) => a.id) },
      "Abgerissene autonome Läufe gefunden und abgeschlossen",
    );
    return interrupted;
  } catch (err) {
    // Kein Abbruch: der Start darf daran nicht scheitern.
    logger.warn({ err }, "Abgerissene Läufe nicht prüfbar — übersprungen");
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
      "Offene Läufe nicht prüfbar — keine Nachprüfung geplant",
    );
    return null;
  }
}

export function recoveryNotice(interrupted: InterruptedRun[]): string | null {
  if (interrupted.length === 0) return null;

  const starts = interrupted
    .map(
      (a) =>
        `${a.begonnen.toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" })} (vor ${a.minuten} Min.)`,
    )
    .join(", ");

  return (
    `ACHTUNG — unterbrochene Arbeit.\n` +
    `${interrupted.length === 1 ? "Ein früherer Lauf wurde" : `${interrupted.length} frühere Läufe wurden`} ` +
    `ohne dokumentierten Abschluss gefunden. Beginn: ${starts}.\n` +
    (interrupted.some((a) => a.schritte?.length)
      ? `Welche Schritte schon liefen, steht unten; ob sie gewirkt haben, steht nur an der Sache selbst. Bevor du etwas davon wiederholst:\n`
      : `Für diese Läufe liegen keine Checkpoints vor. Bevor du etwas davon wiederholst:\n`) +
    `  1. Sieh nach, was tatsächlich schon getan wurde — im Ziel-Fortschritt, im Tagebuch, ` +
    `an der Sache selbst (Datei, Repository, Postfach).\n` +
    `  2. Wiederhole NICHTS mit Außenwirkung blind. Eine Mail, ein Befehl, ein Kauf zweimal ` +
    `ist schlimmer als einmal zu spät.\n` +
    `  3. Steht der Fortschritt nicht im Ziel, trag ihn nach — damit der nächste Abriss ` +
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
    ? `\nBekannte Schritte vor dem Abriss (Checkpoints; Wirkung trotzdem an der Sache prüfen):\n${lines.join("\n")}`
    : "";
}
