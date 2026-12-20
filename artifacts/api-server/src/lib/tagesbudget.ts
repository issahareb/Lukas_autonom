// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * What was used today — and when it ended. WHY THAT MISSED. There's a budget per TRAIN (work
 * loop.ts): tokens and minutes, then it's supposed to sum up. What didn't exist is a limit per DAY.
 * A train can be disciplined and still run forty-eight times a day; the bill comes from the sum, not
 * the single run. Prices per model change, and to put them firmly here would be to claim a number
 * that is wrong tomorrow. Tokens are what is actually measured. If you want to see euros, you need
 * the guild provider prices. This module measures tokens, not euro amounts. TWO THIRD BANDS, and the
 * second one is intentionally off. WARNING (standard 2 million tokens): from here is a note in the
 * protocol and Lukas gets to read it on the next turn. He continues working. STOP (no default): only
 * when operator sets a number. An agent who stops working at noon because of a default that no one
 * chose would be worse than a high bill — he would silently do nothing more.
 * LUKAS_LOCAL_BILLABLE=true includes the local route in this product's UTC daily count.
 */
import { db } from "@workspace/db";
import { tageskostenTable } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { hasUnmeasuredUsage, isBillable, noteUnmeasuredUsage } from "./daily-usage-gaps";
export { noteUnmeasuredUsage };
import { logger } from "./logger";
import type { VerbrauchsQuelle } from "./verbrauch-quelle";

const WARNUNG = () => Number(process.env.LUKAS_TAGESBUDGET_WARNUNG ?? 2_000_000);
const STOPP = () => Number(process.env.LUKAS_TAGESBUDGET_STOPP ?? 0);

// A later successful read cannot recover a missed asynchronous write. Hold
// unattended work in this process for the affected UTC day if a limit is set.
// The independent provider budget remains necessary across process restarts.
let lastMissingWrite = "";

/** The tag in UTC — same limit as in the protocols. */
export function heute(): string {
  return new Date().toISOString().slice(0, 10);
}


export async function verbucheTag(input: {
  provider: string;
  model: string;
  rein: number;
  raus: number;
  ausCache?: number;
  inCache?: number;
  quelle?: VerbrauchsQuelle;
}): Promise<void> {
  if (!isBillable(input.provider)) return;
  if (![input.rein, input.raus, input.ausCache ?? 0, input.inCache ?? 0]
    .every(n => Number.isSafeInteger(n) && n >= 0)) {
    noteUnmeasuredUsage(input.provider);
    return;
  }
  const tag = heute();
  try {
    await db
      .insert(tageskostenTable)
      .values({
        tag,
        provider: input.provider,
        model: input.model,
        quelle: input.quelle ?? "sonstige",
        aufrufe: 1,
        rein: input.rein,
        raus: input.raus,
        ausCache: input.ausCache ?? 0,
        inCache: input.inCache ?? 0,
      })
      /*
       * Aufaddieren statt lesen-rechnen-schreiben. Zwei gleichzeitige Zuege
       * wuerden sich sonst gegenseitig ueberschreiben, und gerade im
       * autonomen Betrieb laufen Dinge nebeneinander.
       */
      .onConflictDoUpdate({
        target: [tageskostenTable.tag, tageskostenTable.provider, tageskostenTable.model, tageskostenTable.quelle],
        set: {
          aufrufe: sql`${tageskostenTable.aufrufe} + 1`,
          rein: sql`${tageskostenTable.rein} + ${input.rein}`,
          raus: sql`${tageskostenTable.raus} + ${input.raus}`,
          ausCache: sql`${tageskostenTable.ausCache} + ${input.ausCache ?? 0}`,
          inCache: sql`${tageskostenTable.inCache} + ${input.inCache ?? 0}`,
          aktualisiert: new Date(),
        },
      });
  } catch (err) {
    // Do not fail an already-completed action or retry a possibly committed write.
    if (tag > lastMissingWrite) lastMissingWrite = tag;
    logger.warn({ err }, "Daily consumption not booked");
  }
}

export type Tagesstand = {
  tag: string;
  tokens: number;
  aufrufe: number;
  warnung: number;
  stopp: number;
  ueberWarnung: boolean;
  ueberStopp: boolean;
  problem?: "read" | "write" | "invalid-usage" | "invalid-limit";
  jeModell: Array<{ model: string; provider: string; tokens: number; aufrufe: number }>;
};

export async function tagesstand(): Promise<Tagesstand> {
  const tag = heute();
  let problem: Tagesstand["problem"];
  let zeilen: Array<{ provider: string; model: string; rein: number; raus: number; ausCache: number; inCache: number; aufrufe: number }> = [];
  try {
    zeilen = await db
      .select({
        provider: tageskostenTable.provider,
        model: tageskostenTable.model,
        rein: tageskostenTable.rein,
        raus: tageskostenTable.raus,
        ausCache: tageskostenTable.ausCache,
        inCache: tageskostenTable.inCache,
        aufrufe: tageskostenTable.aufrufe,
      })
      .from(tageskostenTable)
      .where(eq(tageskostenTable.tag, tag));
  } catch (err) {
    problem = "read";
    logger.debug({ err }, "Day not readable");
  }

  const summe = (z: typeof zeilen[number]) => z.rein + z.raus + (z.ausCache ?? 0) + (z.inCache ?? 0);
  const tokens = zeilen.reduce((s, z) => s + summe(z), 0);
  const aufrufe = zeilen.reduce((s, z) => s + z.aufrufe, 0);
  const warnung = WARNUNG();
  const stopp = STOPP();
  if (hasUnmeasuredUsage(tag)) problem = "invalid-usage";
  if (lastMissingWrite === tag) problem = "write";
  const valid = (value: number) => Number.isSafeInteger(value) && value >= 0;
  if (!valid(tokens) || !valid(aufrufe) || zeilen.some(z =>
    ![z.rein, z.raus, z.ausCache ?? 0, z.inCache ?? 0, z.aufrufe].every(valid))) problem = "invalid-usage";
  if (!valid(stopp)) problem = "invalid-limit";

  const modelle = new Map<string, Tagesstand["jeModell"][number]>();
  for (const z of zeilen) {
    const key = JSON.stringify([z.provider, z.model]);
    const m = modelle.get(key) ?? { model: z.model, provider: z.provider, tokens: 0, aufrufe: 0 };
    m.tokens += summe(z); m.aufrufe += z.aufrufe; modelle.set(key, m);
  }

  return {
    tag,
    tokens,
    aufrufe,
    warnung,
    stopp,
    ...(problem ? { problem } : {}),
    ueberWarnung: warnung > 0 && tokens >= warnung,
    ueberStopp: stopp > 0 && tokens >= stopp,
    jeModell: [...modelle.values()]
      .sort((a, b) => b.tokens - a.tokens),
  };
}

/**
 * Can a paid model call happen now? `istOperator` is the exception that needs to be made: if
 * operator sits in the chat and asks something, a "no longer today" is the wrong answer - he decides
 * for himself whether it is worth it. Autonomous runs are braked, i.e. exactly what spends money
 * without supervision.
 */
export async function budgetTor(opts: { istBetreiber?: boolean } = {}): Promise<{ weiter: boolean; grund?: string; stand: Tagesstand }> {
  const stand = await tagesstand();
  if (stand.problem && !opts.istBetreiber && (stand.stopp > 0 || stand.problem === "invalid-limit")) {
    const grund = stand.problem === "invalid-limit"
      ? "Die Tagesgrenze ist ungültig. Autonome Läufe pausieren, bis eine gültige Grenze festgelegt ist."
      : "Der heutige Tokenverbrauch ist unvollständig. Autonome Läufe pausieren, solange die Tagesgrenze nicht verlässlich geprüft werden kann.";
    logger.warn({ problem: stand.problem }, "Daily budget not verifiable");
    return { weiter: false, grund, stand };
  }
  if (stand.ueberStopp && !opts.istBetreiber) {
    const grund =
      `Tagesbudget aufgebraucht: ${stand.tokens.toLocaleString("de-DE")} von ` +
      `${stand.stopp.toLocaleString("de-DE")} Tokens. Autonome Läufe pausieren bis morgen; ` +
      `{{BETREIBERS}} eigene Anfragen laufen weiter.`;
    logger.warn({ tokens: stand.tokens, stopp: stand.stopp }, "Daily budget reached — pause autonomous runs");
    return { weiter: false, grund, stand };
  }
  return { weiter: true, stand };
}

/** The set for the system prompt when it gets tight. */
export async function budgetHinweis(): Promise<string> {
  const stand = await tagesstand();
  if (stand.problem) return "Der Tagesverbrauch oder die Tagesgrenze lässt sich gerade nicht zuverlässig prüfen. Keine Aussagen über verbleibendes Guthaben ableiten.";
  if (!stand.ueberWarnung) return "";
  return (
    `HEUTIGER VERBRAUCH: ${stand.tokens.toLocaleString("de-DE")} Tokens in ${stand.aufrufe} Modellaufrufen — ` +
    `über der Warnschwelle von ${stand.warnung.toLocaleString("de-DE")}. Arbeite sparsamer: ` +
    `weniger Runden, kürzere Kontexte, kein Modellaufruf für etwas, das du schon weißt. ` +
    `Wenn eine Aufgabe teuer wird, sag es {{BETREIBER}}, statt sie stillschweigend durchzuziehen.`
  );
}
