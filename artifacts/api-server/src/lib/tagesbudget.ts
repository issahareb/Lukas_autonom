// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Was heute schon verbraucht wurde — und ab wann Schluss ist.
 *
 * WARUM DAS FEHLTE. Es gibt ein Budget pro ZUG (arbeitsschleife.ts): Tokens
 * und Minuten, danach soll er zusammenfassen. Was es nicht gab, ist eine
 * Grenze pro TAG. Ein Zug kann diszipliniert sein und trotzdem achtundvierzig
 * Mal am Tag laufen; die Rechnung entsteht aus der Summe, nicht aus dem
 * einzelnen Lauf. Bemerkt haette man das erst auf der Abrechnung.
 *
 * WARUM TOKENS UND NICHT EURO. Preise pro Modell aendern sich, und sie hier
 * fest einzutragen hiesse, eine Zahl zu behaupten, die morgen falsch ist.
 * Tokens sind das, was tatsaechlich gemessen wird. Wer Euro sehen will,
 * braucht die jeweils gueltigen Providerpreise. Dieses Modul misst Tokens,
 * keine Eurobetraege.
 *
 * ZWEI SCHWELLEN, und die zweite ist absichtlich aus.
 *
 *   WARNUNG (Standard 2 Mio. Tokens): ab hier steht ein Hinweis im Protokoll
 *   und Lukas bekommt ihn im naechsten Zug zu lesen. Er arbeitet weiter.
 *
 *   STOPP (Standard: keiner): erst wenn Betreiber eine Zahl setzt. Ein Agent, der
 *   mittags aufhoert zu arbeiten, weil eine Voreinstellung griff, die niemand
 *   gewaehlt hat, waere schlimmer als eine hohe Rechnung — er wuerde
 *   stillschweigend nichts mehr tun.
 *
 * A local proxy may still call a paid service. LUKAS_LOCAL_BILLABLE=true
 * includes the local route in this product's UTC daily count.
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

/** Der Tag in UTC — dieselbe Grenze wie in den Protokollen. */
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
    logger.warn({ err }, "Tagesverbrauch nicht gebucht");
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
    logger.debug({ err }, "Tagesstand nicht lesbar");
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
 * Darf jetzt noch ein kostenpflichtiger Modellaufruf passieren?
 *
 * `istBetreiber` ist die Ausnahme, die es braucht: wenn Betreiber im Chat sitzt und
 * etwas fragt, ist ein "heute nicht mehr" die falsche Antwort — er entscheidet
 * dann selbst, ob es ihm das wert ist. Gebremst werden autonome Laeufe, also
 * genau das, was ohne Aufsicht Geld ausgibt.
 */
export async function budgetTor(opts: { istBetreiber?: boolean } = {}): Promise<{ weiter: boolean; grund?: string; stand: Tagesstand }> {
  const stand = await tagesstand();
  if (stand.problem && !opts.istBetreiber && (stand.stopp > 0 || stand.problem === "invalid-limit")) {
    const grund = stand.problem === "invalid-limit"
      ? "Die Tagesgrenze ist ungültig. Autonome Läufe pausieren, bis eine gültige Grenze festgelegt ist."
      : "Der heutige Tokenverbrauch ist unvollständig. Autonome Läufe pausieren, solange die Tagesgrenze nicht verlässlich geprüft werden kann.";
    logger.warn({ problem: stand.problem }, "Tagesbudget nicht überprüfbar");
    return { weiter: false, grund, stand };
  }
  if (stand.ueberStopp && !opts.istBetreiber) {
    const grund =
      `Tagesbudget aufgebraucht: ${stand.tokens.toLocaleString("de-DE")} von ` +
      `${stand.stopp.toLocaleString("de-DE")} Tokens. Autonome Läufe pausieren bis morgen; ` +
      `{{BETREIBERS}} eigene Anfragen laufen weiter.`;
    logger.warn({ tokens: stand.tokens, stopp: stand.stopp }, "Tagesbudget erreicht — autonome Läufe pausieren");
    return { weiter: false, grund, stand };
  }
  return { weiter: true, stand };
}

/** Der Satz fuer den System-Prompt, wenn es eng wird. Sonst leer. */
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
