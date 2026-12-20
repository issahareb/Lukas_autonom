// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { projektSchluessel, projekteImText, aliasSchluessel } from "./project-aliases";
/*
 * Targeted access to memory through the graph — instead of reading everything. So far, each memory
 * question went like this: get 500 memories, 300 claims, 150 episodes, and up to 300 chat lines from
 * the database, evaluate them in JavaScript, keep the top eight. That's a full table run per message
 * — and it gets more expensive the more Luke remembers. So it's the other way around than it should
 * be. The structure for the targeted path is long there: `claims` form subject -> Praedikat ->
 * Value, and `upsertClaim` normalizes the subject ("example Studio" -> "example_studio"). This is a
 * stable Entitaetslockessel. gebran.ts already builds a knot-edge graph from it — but only as a
 * snapshot to look at, not as something to query. Here, the same graph becomes queried: determine
 * entry nodes from the question, go one to two steps, complete. Important for the direction: an edge
 * can stand on both sides. "example_studio gruendet_von anna" and "anna gruendete example_studio"
 * are the same connection. Therefore, not only is searched about `subject`, but also about `value` -
 * otherwise Lukas will not find half the neighborhood.
 */
import { db } from "@workspace/db";
import { claimsTable, memoriesTable, episodesTable, type Claim } from "@workspace/db";
import { desc, inArray, or, sql } from "drizzle-orm";
import { logger } from "./logger";

/** The same normalization as in memory-writer.ts — keys must fit. */
export function normEntitaet(s: string): string {
  return projektSchluessel(s);
}

/*
 * Without this list, "my company example studio" also becomes "my" and "company" as the entry point
 * — and then, on a universal word, half of the database hangs.
 */
const STOPP = new Set([
  "und", "oder", "aber", "der", "die", "das", "den", "dem", "des", "ein", "eine",
  "einen", "einem", "eines", "ich", "du", "er", "sie", "es", "wir", "ihr", "mein",
  "meine", "meinen", "dein", "deine", "was", "wer", "wie", "wo", "wann", "warum",
  "ist", "sind", "war", "waren", "hat", "habe", "haben", "kann", "kannst", "soll",
  "mit", "von", "fuer", "für", "auf", "aus", "bei", "nach", "über", "unter", "zum",
  "zur", "noch", "auch", "mal", "bitte", "sag", "sage", "erzähl", "erzaehl", "weißt",
  "weisst", "kennst", "thema", "sachen", "dinge", "etwas", "alles", "nichts",
]);

/**
 * Candidates for entry nodes from a question. Word strings up to length 3 are formed, lengthened
 * first: "Example Studio" should meet "example" BEFORE, otherwise you end up on a more general node
 * than necessary and drag its entire neighborhood with you.
 */
export function entitaetskandidaten(frage: string, maximal = 12): string[] {
  const woerter = frage
    .toLowerCase()
    .split(/[^\p{L}\p{N}_-]+/u)
    .map((w) => w.trim())
    .filter(Boolean);

  const kandidaten: string[] = projekteImText(frage).map(p => p.id);
  for (const laenge of [3, 2, 1]) {
    for (let i = 0; i + laenge <= woerter.length; i++) {
      const teil = woerter.slice(i, i + laenge);
      // A word sequence consisting only of universal words is of no use.
      if (teil.every((w) => STOPP.has(w) || w.length <= 2)) continue;
      // Individual words must carry for themselves; in successions a short word may stand.
      if (laenge === 1 && (STOPP.has(teil[0]) || teil[0].length <= 3)) continue;
      const key = normEntitaet(teil.join(" "));
      if (key && !kandidaten.includes(key)) kandidaten.push(key);
    }
  }
  return kandidaten.slice(0, maximal);
}

export type GraphKante = {
  von: string;
  praedikat: string;
  nach: string;
  claim: Claim;
  /** Step 1 = directly at the entrance, 2 = one knot further. */
  schritt: number;
};

export type Nachbarschaft = {
  einstieg: string[];
  kanten: GraphKante[];
  /** All the notorious Entities, Entry included. */
  knoten: string[];
  episodenIds: number[];
};

/**
 * Pure function over already loaded lines: this allows the running behavior to be checked without a
 * database (see scripts/check-memory-graph.mjs).
 */
export function laufeGraph(
  einstieg: string[],
  claims: Claim[],
  tiefe = 2,
  maxKanten = 24,
): Nachbarschaft {
  const besucht = new Set(einstieg);
  const kanten: GraphKante[] = [];
  const episodenIds = new Set<number>();

  let front = [...einstieg];

  for (let schritt = 1; schritt <= tiefe && front.length > 0 && kanten.length < maxKanten; schritt++) {
    const naechsteFront: string[] = [];
    const aktuell = new Set(front);

    for (const c of claims) {
      if (kanten.length >= maxKanten) break;

      const subjekt = normEntitaet(c.subject);
      const wert = normEntitaet(c.value);

      // Edge counts if ONE of the two sides is on the current front.
      const trifftSubjekt = aktuell.has(subjekt);
      const trifftWert = aktuell.has(wert);
      if (!trifftSubjekt && !trifftWert) continue;

      // Do not record the same statement twice if both sides fit.
      if (kanten.some((k) => k.claim.id === c.id)) continue;

      kanten.push({ von: subjekt, praedikat: c.predicate, nach: wert, claim: c, schritt });
      if (c.episodeId) episodenIds.add(c.episodeId);

      // The other side is the next node.
      const gegenueber = trifftSubjekt ? wert : subjekt;
      if (gegenueber && !besucht.has(gegenueber)) {
        besucht.add(gegenueber);
        naechsteFront.push(gegenueber);
      }
    }

    front = naechsteFront;
  }

  return {
    einstieg,
    kanten,
    knoten: [...besucht],
    episodenIds: [...episodenIds],
  };
}

/*
 * Same normalization as normEntitaet(), but in SQL — so that the value side of an edge can be
 * compared directly in the database and not all claims have to migrate to node.
 */
const wertSchluessel = sql<string>`lower(regexp_replace(btrim(${claimsTable.value}), '\\s+', '_', 'g'))`;

/** Claims related to one of the wanted entities – on both sides. */
async function claimsUm(schluessel: string[], grenze: number): Promise<Claim[]> {
  if (schluessel.length === 0) return [];
  schluessel = aliasSchluessel(schluessel);
  return db
    .select()
    .from(claimsTable)
    .where(or(inArray(claimsTable.subject, schluessel), inArray(wertSchluessel, schluessel)))
    .orderBy(desc(claimsTable.confidence), desc(claimsTable.observedAt))
    .limit(grenze);
}

/**
 * Which of the candidates are actually nodes in the graph? Consciously, just exact hits on the
 * normalized key. A "%by%" ILIKE would also be "example" and "when" catching and orphaning the entry
 * — and the whole point of the exercise is to hit EXACTLY.
 */
export async function einstiegsknoten(frage: string): Promise<string[]> {
  const kandidaten = entitaetskandidaten(frage);
  if (kandidaten.length === 0) return [];

  /*
   * A query that returns both sides of a statement, and it would be obvious to search first about
   * the subjects and then look up the value page for each candidate. These would be two round trips
   * in a row for two candidates — and thus the advantage of the targeted entry would be used up
   * again before the first step in the graph is done.
   */
  const treffer = await db
    .selectDistinct({ subjekt: claimsTable.subject, wert: wertSchluessel })
    .from(claimsTable)
    .where(or(inArray(claimsTable.subject, aliasSchluessel(kandidaten)), inArray(wertSchluessel, aliasSchluessel(kandidaten))));

  const vorhanden = new Set<string>();
  for (const t of treffer) {
    vorhanden.add(normEntitaet(t.subjekt));
    if (t.wert) vorhanden.add(normEntitaet(String(t.wert)));
  }

  // Maintain order of candidates: longest word sequence first.
  return kandidaten.filter((k) => vorhanden.has(k)).slice(0, 4);
}

export type GraphTreffer = { text: string; score: number; claimId: number; kontext?: string; observedAt?: Date };

const descriptive = new Set(["ist", "branche", "typ", "kategorie"]);

/** Attach one verified description to a verified, outgoing relation. Keep
 * both sources explicit and do not promote alternatives or sibling projects.
 * The graph walk is bounded. At its limit we cannot exclude competing edges. */
export function verifiedNeighbour(edge: GraphKante, graph: Nachbarschaft): GraphKante | undefined {
  if (edge.schritt !== 1 || edge.claim.status !== "verified" || edge.claim.confidence < 0.7 ||
      edge.claim.value.length > 120 || edge.claim.sourceType === "moltbook" ||
      !graph.einstieg.includes(edge.von) || graph.einstieg.includes(edge.nach) ||
      !edge.nach || graph.kanten.length >= 24) return;
  const attributes = graph.kanten.filter(k =>
    k.schritt === 2 && k.von === edge.nach && descriptive.has(k.praedikat));
  if (attributes.length !== 1) return;
  const attribute = attributes[0]!;
  if (attribute.claim.status !== "verified" || attribute.claim.confidence < 0.7 ||
      attribute.claim.sourceType === "moltbook" || attribute.claim.subject.length > 120 ||
      attribute.claim.value.length > 120 || /[\r\n]/.test(attribute.claim.value) ||
      projekteImText(attribute.claim.value).length ||
      attribute.nach === edge.von || attribute.nach === edge.nach || !attribute.nach) return;
  return attribute;
}

/** Keep a neighbour's descriptive attributes with their actual connecting
 * claim. Following an owner's other projects is not descriptive context. */
export function graphKontext(kante: GraphKante, nachbarschaft: Nachbarschaft): string | undefined {
  if (kante.schritt !== 2 || !descriptive.has(kante.praedikat)) return;
  const verbindung = nachbarschaft.kanten.find(k => k.schritt === 1 &&
    (k.von === kante.von || k.nach === kante.von));
  if (!verbindung) return;
  const c = verbindung.claim;
  return `${c.subject.replace(/_/g, " ")} → ${c.predicate.replace(/_/g, " ")}: "${c.value}" ` +
    `(Status ${c.status}, Vertrauen ${(c.confidence * 100).toFixed(0)}%)`;
}

/**
 * Neighborhood of a question as a finished hit. Two rounds instead of a table run: first the claims
 * at the beginning, then the neighbors found, both via indexed columns.
 */
export async function graphTreffer(
  frage: string,
  grenze = 8,
): Promise<{ treffer: GraphTreffer[]; einstieg: string[]; knoten: string[]; episodenIds: number[] }> {
  try {
    const einstieg = await einstiegsknoten(frage);
    if (einstieg.length === 0) return { treffer: [], einstieg: [], knoten: [], episodenIds: [] };

    // Round 1: Direct neighborhood.
    const initial = await claimsUm(einstieg, 60);
    const runde1 = initial.filter(c => c.status !== "retracted");
    const nah = laufeGraph(einstieg, runde1, 1, 40);

    // Round 2: the detected nodes without reloading the entry points.
    const neueKnoten = nah.knoten.filter((k) => !einstieg.includes(k)).slice(0, 8);
    const adjacent = neueKnoten.length > 0 ? await claimsUm(neueKnoten, 40) : [];
    const runde2 = adjacent.filter(c => c.status !== "retracted");

    const alle = [...runde1, ...runde2];
    const nachbarschaft = laufeGraph(einstieg, alle, 2, 24);

    const attached = new Set<number>();
    const treffer: GraphTreffer[] = nachbarschaft.kanten.map((k) => {
      const c = k.claim;
      const info = initial.length < 60 && adjacent.length < 40 ? verifiedNeighbour(k, nachbarschaft)?.claim : undefined;
      if (info) attached.add(info.id);
      const richtung = k.schritt === 1 ? "" : ` (über ${k.von})`;
      const status =
        c.status === "verified" ? "verifiziert"
        : c.status === "corroborated" ? "mehrfach gestützt"
        : c.status === "contradicted" ? "WIDERSPRÜCHLICH"
        : c.status === "retracted" ? "zurückgezogen"
        : "unbelegt";
      return {
        claimId: c.id,
        observedAt: c.observedAt,
        kontext: info
          ? `[Quelle #${info.id}, ${info.observedAt.toISOString()}] ${info.subject.replace(/_/g," ")} → ${info.predicate}: ${JSON.stringify(info.value)} (verifiziert, Vertrauen ${(info.confidence * 100).toFixed(0)}%)`
          : graphKontext(k, nachbarschaft),
        text:
          `[Graph${richtung}] ${c.subject.replace(/_/g, " ")} → ` +
          `${c.predicate.replace(/_/g, " ")}: "${c.value}" ` +
          `(${status}, Vertrauen ${(c.confidence * 100).toFixed(0)}%)`,
        // Step 1 counts full, step 2 only half — Nearly sleeps distance.
        score: c.confidence * (k.schritt === 1 ? 1 : 0.5) * (c.status === "retracted" ? 0.2 : 1),
      };
    });

    treffer.sort((a, b) => b.score - a.score);
    logger.info(
      { einstieg, kanten: nachbarschaft.kanten.length, geladen: alle.length },
      "Graph-Retrieval",
    );
    return {
      treffer: treffer.filter(t => !attached.has(t.claimId)).slice(0, grenze),
      einstieg,
      knoten: nachbarschaft.knoten,
      episodenIds: nachbarschaft.episodenIds,
    };
  } catch (err) {
    // If the graph fails, the rated search remains as a way.
    logger.warn({ err }, "Graph retrieval failed — use only the rated search");
    return { treffer: [], einstieg: [], knoten: [], episodenIds: [] };
  }
}

/** Memories that hail from one of the found Entities. */
export async function erinnerungenZuKnoten(knoten: string[], grenze = 5) {
  if (knoten.length === 0) return [];
  try {
    // Two ways to the same entity: set as a tag or named in the text.
    const bedingungen = aliasSchluessel(knoten).flatMap((k) => {
      const klartext = k.replace(/_/g, " ");
      return [
        sql`${memoriesTable.tags} @> ${JSON.stringify([k])}::jsonb`,
        sql`${memoriesTable.tags} @> ${JSON.stringify([klartext])}::jsonb`,
        sql`lower(${memoriesTable.content}) like ${"%" + klartext + "%"}`,
      ];
    });
    return await db
      .select()
      .from(memoriesTable)
      .where(or(...bedingungen))
      .orderBy(desc(memoriesTable.importance), desc(memoriesTable.createdAt))
      .limit(grenze);
  } catch (err) {
    logger.warn({ err }, "Memories of Graph Node Failed");
    return [];
  }
}

/** Episodes from which the found statements originate. */
export async function episodenZuIds(ids: number[], grenze = 3) {
  if (ids.length === 0) return [];
  try {
    return await db
      .select()
      .from(episodesTable)
      .where(inArray(episodesTable.id, ids.slice(0, grenze)))
      .orderBy(desc(episodesTable.startedAt))
      .limit(grenze);
  } catch (err) {
    logger.warn({ err }, "Episodes of Graph Node Failed");
    return [];
  }
}
