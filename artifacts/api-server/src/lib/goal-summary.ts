// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libGoalSummaryMessages as localizedCopy } from "../locales/de";
/*
 * Goal balance — what a goal cost and what it brought. Lukas sets his own goals and works on them in
 * autonomy. Until now, it was not visible whether this was worth it: one goal could eat twenty runs
 * and millions of tokens without anyone (including Lukas) comparing it to the result. Every
 * operation in which create_goal or update_goal is called for a target is assigned to the target
 * (lukas_ziel_arbeit). The measured model calls of this work cycle result in the effort; decreases
 * (human or test run) and Lukas' own benefit indication are indicated next to it. The effort is
 * measured, the benefit an indication — so it is also in the text that Lukas sees.
 */
import { db, zielArbeitTable as goalWorkTable, verbrauchAufrufe as usageCalls, verbrauchAbnahmen as usageReviews } from "@workspace/db";
import { eq, inArray, sql } from "drizzle-orm";
import { aktuellerAuftragId as currentJobId } from "./usage-job";
import { logger } from "./logger";

type GoalSummary = {
  arbeitsgaenge: number;
  aufrufe: number;
  eingabe: number;
  cacheLesen: number;
  ausgabe: number;
  modellSekunden: number;
  abnahmenBestanden: number;
  abnahmenAbgelehnt: number;
};

const LEER: GoalSummary = { arbeitsgaenge: 0, aufrufe: 0, eingabe: 0, cacheLesen: 0, ausgabe: 0, modellSekunden: 0, abnahmenBestanden: 0, abnahmenAbgelehnt: 0 };

/** Assigns the current operation to the target. Errors never slow down the tool. */
async function recordGoalWork(goalId: number): Promise<void> {
  const rootId = currentJobId();
  if (!rootId || !Number.isInteger(goalId) || goalId <= 0) return;
  try {
    await db.insert(goalWorkTable).values({ goalId, rootId }).onConflictDoNothing();
  } catch (err) {
    logger.warn({ err, goalId }, "Target balance: assignment not stored");
  }
}

/** Sums the measured calls and decreases of all the working ranges of a target. */
async function goalSummary(goalId: number): Promise<GoalSummary> {
  const roots = (await db.select({ rootId: goalWorkTable.rootId }).from(goalWorkTable).where(eq(goalWorkTable.goalId, goalId)))
    .map((r) => r.rootId);
  if (!roots.length) return { ...LEER };
  const [a] = await db.select({
    aufrufe: sql<number>`count(*)::int`,
    eingabe: sql<number>`coalesce(sum(${usageCalls.eingabe}),0)::bigint`,
    cacheLesen: sql<number>`coalesce(sum(${usageCalls.cacheLesen}),0)::bigint`,
    ausgabe: sql<number>`coalesce(sum(${usageCalls.ausgabe}),0)::bigint`,
    dauerMs: sql<number>`coalesce(sum(${usageCalls.dauerMs}),0)::bigint`,
  }).from(usageCalls).where(inArray(usageCalls.rootId, roots));
  const reviews = await db.select({ ergebnis: usageReviews.ergebnis }).from(usageReviews).where(inArray(usageReviews.rootId, roots));
  return summaryOff(roots.length, a, reviews.map((x) => x.ergebnis));
}

/** Pure, so testable: Numbers from the database -> balance sheet. */
function summaryOff(
  jobs: number,
  a: { aufrufe?: unknown; eingabe?: unknown; cacheLesen?: unknown; ausgabe?: unknown; dauerMs?: unknown } | undefined,
  reviews: string[],
): GoalSummary {
  const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return {
    arbeitsgaenge: jobs,
    aufrufe: n(a?.aufrufe),
    eingabe: n(a?.eingabe),
    cacheLesen: n(a?.cacheLesen),
    ausgabe: n(a?.ausgabe),
    modellSekunden: Math.round(n(a?.dauerMs) / 1000),
    abnahmenBestanden: reviews.filter((e) => e === "erfolgreich").length,
    abnahmenAbgelehnt: reviews.filter((e) => e === "fehlgeschlagen").length,
  };
}

const tsd = (x: number) => (x >= 1_000_000 ? `${(x / 1_000_000).toFixed(1)} Mio.` : x >= 1000 ? `${Math.round(x / 1000)} Tsd.` : String(x));

/** A line for prompt and tool response. */
function summaryLine(b: GoalSummary, since?: Date, now = new Date()): string {
  if (!b.arbeitsgaenge) return localizedCopy.summaryLineEffortNothingMeasuredYet;
  const days = since ? Math.max(0, Math.round((now.getTime() - since.getTime()) / 86_400_000)) : undefined;
  const parts = [
    `${b.arbeitsgaenge} ${b.arbeitsgaenge === 1 ? "Arbeitsgang" : "Arbeitsgänge"}`,
    `${b.aufrufe} Modellaufrufe`,
    `${tsd(b.eingabe + b.cacheLesen)} Tokens rein (davon ${tsd(b.cacheLesen)} Cache), ${tsd(b.ausgabe)} raus`,
    `${Math.round(b.modellSekunden / 60)} min Modellzeit`,
  ];
  if (days !== undefined) parts.push(`seit ${days} Tag${days === 1 ? "" : "en"}`);
  if (b.abnahmenBestanden || b.abnahmenAbgelehnt) parts.push(`Abnahmen: ${b.abnahmenBestanden} bestanden, ${b.abnahmenAbgelehnt} abgelehnt`);
  return `Aufwand (gemessen): ${parts.join(" · ")}`;
}

/** Balance sheets of several goals at once; errors result in an empty balance sheet instead of a cancellation. */
async function goalSummaries(goalIds: number[]): Promise<Map<number, GoalSummary>> {
  const out = new Map<number, GoalSummary>();
  await Promise.all(goalIds.map(async (id) => {
    try { out.set(id, await goalSummary(id)); } catch { out.set(id, { ...LEER }); }
  }));
  return out;
}

// Preserve the existing module API for consumers.
export type { GoalSummary as ZielBilanz };
export { recordGoalWork as merkeZielArbeit };
export { goalSummary as zielBilanz };
export { summaryOff as bilanzAus };
export { summaryLine as bilanzZeile };
export { goalSummaries as zielBilanzen };
