// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Goal balance — what a goal cost and what it brought. Lukas sets his own goals and works on them in
 * autonomy. Until now, it was not visible whether this was worth it: one goal could eat twenty runs
 * and millions of tokens without anyone (including Lukas) comparing it to the result. Every
 * operation in which create_goal or update_goal is called for a target is assigned to the target
 * (lukas_ziel_arbeit). The measured model calls of this work cycle result in the effort; decreases
 * (human or test run) and Lukas' own benefit indication are indicated next to it. The effort is
 * measured, the benefit an indication — so it is also in the text that Lukas sees.
 */
import { db, zielArbeitTable, verbrauchAufrufe, verbrauchAbnahmen } from "@workspace/db";
import { eq, inArray, sql } from "drizzle-orm";
import { aktuellerAuftragId } from "./verbrauch-auftrag";
import { logger } from "./logger";

export type ZielBilanz = {
  arbeitsgaenge: number;
  aufrufe: number;
  eingabe: number;
  cacheLesen: number;
  ausgabe: number;
  modellSekunden: number;
  abnahmenBestanden: number;
  abnahmenAbgelehnt: number;
};

const LEER: ZielBilanz = { arbeitsgaenge: 0, aufrufe: 0, eingabe: 0, cacheLesen: 0, ausgabe: 0, modellSekunden: 0, abnahmenBestanden: 0, abnahmenAbgelehnt: 0 };

/** Assigns the current operation to the target. Errors never slow down the tool. */
export async function merkeZielArbeit(goalId: number): Promise<void> {
  const rootId = aktuellerAuftragId();
  if (!rootId || !Number.isInteger(goalId) || goalId <= 0) return;
  try {
    await db.insert(zielArbeitTable).values({ goalId, rootId }).onConflictDoNothing();
  } catch (err) {
    logger.warn({ err, goalId }, "Target balance: assignment not stored");
  }
}

/** Sums the measured calls and decreases of all the working ranges of a target. */
export async function zielBilanz(goalId: number): Promise<ZielBilanz> {
  const roots = (await db.select({ rootId: zielArbeitTable.rootId }).from(zielArbeitTable).where(eq(zielArbeitTable.goalId, goalId)))
    .map((r) => r.rootId);
  if (!roots.length) return { ...LEER };
  const [a] = await db.select({
    aufrufe: sql<number>`count(*)::int`,
    eingabe: sql<number>`coalesce(sum(${verbrauchAufrufe.eingabe}),0)::bigint`,
    cacheLesen: sql<number>`coalesce(sum(${verbrauchAufrufe.cacheLesen}),0)::bigint`,
    ausgabe: sql<number>`coalesce(sum(${verbrauchAufrufe.ausgabe}),0)::bigint`,
    dauerMs: sql<number>`coalesce(sum(${verbrauchAufrufe.dauerMs}),0)::bigint`,
  }).from(verbrauchAufrufe).where(inArray(verbrauchAufrufe.rootId, roots));
  const abnahmen = await db.select({ ergebnis: verbrauchAbnahmen.ergebnis }).from(verbrauchAbnahmen).where(inArray(verbrauchAbnahmen.rootId, roots));
  return bilanzAus(roots.length, a, abnahmen.map((x) => x.ergebnis));
}

/** Pure, so testable: Numbers from the database -> balance sheet. */
export function bilanzAus(
  arbeitsgaenge: number,
  a: { aufrufe?: unknown; eingabe?: unknown; cacheLesen?: unknown; ausgabe?: unknown; dauerMs?: unknown } | undefined,
  abnahmen: string[],
): ZielBilanz {
  const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return {
    arbeitsgaenge,
    aufrufe: n(a?.aufrufe),
    eingabe: n(a?.eingabe),
    cacheLesen: n(a?.cacheLesen),
    ausgabe: n(a?.ausgabe),
    modellSekunden: Math.round(n(a?.dauerMs) / 1000),
    abnahmenBestanden: abnahmen.filter((e) => e === "erfolgreich").length,
    abnahmenAbgelehnt: abnahmen.filter((e) => e === "fehlgeschlagen").length,
  };
}

const tsd = (x: number) => (x >= 1_000_000 ? `${(x / 1_000_000).toFixed(1)} Mio.` : x >= 1000 ? `${Math.round(x / 1000)} Tsd.` : String(x));

/** A line for prompt and tool response. */
export function bilanzZeile(b: ZielBilanz, seit?: Date, jetzt = new Date()): string {
  if (!b.arbeitsgaenge) return "Aufwand: noch nichts gemessen";
  const tage = seit ? Math.max(0, Math.round((jetzt.getTime() - seit.getTime()) / 86_400_000)) : undefined;
  const teile = [
    `${b.arbeitsgaenge} ${b.arbeitsgaenge === 1 ? "Arbeitsgang" : "Arbeitsgänge"}`,
    `${b.aufrufe} Modellaufrufe`,
    `${tsd(b.eingabe + b.cacheLesen)} Tokens rein (davon ${tsd(b.cacheLesen)} Cache), ${tsd(b.ausgabe)} raus`,
    `${Math.round(b.modellSekunden / 60)} min Modellzeit`,
  ];
  if (tage !== undefined) teile.push(`seit ${tage} Tag${tage === 1 ? "" : "en"}`);
  if (b.abnahmenBestanden || b.abnahmenAbgelehnt) teile.push(`Abnahmen: ${b.abnahmenBestanden} bestanden, ${b.abnahmenAbgelehnt} abgelehnt`);
  return `Aufwand (gemessen): ${teile.join(" · ")}`;
}

/** Balance sheets of several goals at once; errors result in an empty balance sheet instead of a cancellation. */
export async function zielBilanzen(goalIds: number[]): Promise<Map<number, ZielBilanz>> {
  const out = new Map<number, ZielBilanz>();
  await Promise.all(goalIds.map(async (id) => {
    try { out.set(id, await zielBilanz(id)); } catch { out.set(id, { ...LEER }); }
  }));
  return out;
}
