// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Zielbilanz — was ein Ziel gekostet und was es gebracht hat.
 *
 * Lukas setzt sich eigene Ziele und arbeitet in der Autonomie daran. Bisher
 * war nicht sichtbar, ob sich das lohnt: ein Ziel konnte zwanzig Laeufe und
 * Millionen Tokens fressen, ohne dass jemand (auch Lukas nicht) es mit dem
 * Ergebnis verglich.
 *
 * Jeder Arbeitsgang, in dem create_goal oder update_goal fuer ein Ziel
 * aufgerufen wird, wird dem Ziel zugeordnet (lukas_ziel_arbeit). Aus den
 * gemessenen Modellaufrufen dieser Arbeitsgaenge ergibt sich der Aufwand;
 * Abnahmen (Mensch oder Testlauf) und Lukas' eigene Nutzenangabe stehen
 * daneben. Der Aufwand ist gemessen, der Nutzen eine Angabe — so steht es
 * auch im Text, den Lukas sieht.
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

/** Ordnet den laufenden Arbeitsgang dem Ziel zu. Fehler bremsen das Werkzeug nie. */
export async function merkeZielArbeit(goalId: number): Promise<void> {
  const rootId = aktuellerAuftragId();
  if (!rootId || !Number.isInteger(goalId) || goalId <= 0) return;
  try {
    await db.insert(zielArbeitTable).values({ goalId, rootId }).onConflictDoNothing();
  } catch (err) {
    logger.warn({ err, goalId }, "Zielbilanz: Zuordnung nicht gespeichert");
  }
}

/** Summiert die gemessenen Aufrufe und Abnahmen aller Arbeitsgaenge eines Ziels. */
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

/** Rein, damit testbar: Zahlen aus der Datenbank -> Bilanz. */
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

/** Eine Zeile fuer Prompt und Werkzeugantwort. */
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

/** Bilanzen mehrerer Ziele auf einmal; Fehler ergeben eine leere Bilanz statt eines Abbruchs. */
export async function zielBilanzen(goalIds: number[]): Promise<Map<number, ZielBilanz>> {
  const out = new Map<number, ZielBilanz>();
  await Promise.all(goalIds.map(async (id) => {
    try { out.set(id, await zielBilanz(id)); } catch { out.set(id, { ...LEER }); }
  }));
  return out;
}
