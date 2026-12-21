// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libMemoryGraphMessages as localizedCopy } from "../locales/de";
import { projectKey, projectsInText, aliasKey } from "./project-aliases";
/*
 * Targeted access to memory through the graph — instead of reading everything. So far, each memory
 * question went like this: get 500 memories, 300 claims, 150 episodes, and up to 300 chat lines from
 * the database, evaluate them in JavaScript, keep the top eight. That's a full table run per message
 * — and it gets more expensive the more Lukas remembers. So it's the other way around than it should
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
export function normEntity(s: string): string {
  return projectKey(s);
}

/*
 * Without this list, "my company example studio" also becomes "my" and "company" as the entry point
 * — and then, on a universal word, half of the database hangs.
 */
const STOP = new Set([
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
export function entityCandidates(question: string, maximal = 12): string[] {
  const words = question
    .toLowerCase()
    .split(/[^\p{L}\p{N}_-]+/u)
    .map((w) => w.trim())
    .filter(Boolean);

  const candidates: string[] = projectsInText(question).map(p => p.id);
  for (const lengthValue of [3, 2, 1]) {
    for (let i = 0; i + lengthValue <= words.length; i++) {
      const part = words.slice(i, i + lengthValue);
      // A word sequence consisting only of universal words is of no use.
      if (part.every((w) => STOP.has(w) || w.length <= 2)) continue;
      // Individual words must carry for themselves; in successions a short word may stand.
      if (lengthValue === 1 && (STOP.has(part[0]) || part[0].length <= 3)) continue;
      const key = normEntity(part.join(" "));
      if (key && !candidates.includes(key)) candidates.push(key);
    }
  }
  return candidates.slice(0, maximal);
}

export type GraphEdge = {
  von: string;
  praedikat: string;
  nach: string;
  claim: Claim;
  /** Step 1 = directly at the entrance, 2 = one knot further. */
  schritt: number;
};

export type Neighborhood = {
  einstieg: string[];
  kanten: GraphEdge[];
  /** All the notorious Entities, Entry included. */
  knoten: string[];
  episodenIds: number[];
};

/**
 * Pure function over already loaded lines: this allows the running behavior to be checked without a
 * database (see scripts/check-memory-graph.mjs).
 */
export function runGraph(
  entry: string[],
  claims: Claim[],
  depth = 2,
  maxEdges = 24,
): Neighborhood {
  const visited = new Set(entry);
  const edges: GraphEdge[] = [];
  const episodesIds = new Set<number>();

  let front = [...entry];

  for (let step = 1; step <= depth && front.length > 0 && edges.length < maxEdges; step++) {
    const nextFront: string[] = [];
    const current = new Set(front);

    for (const c of claims) {
      if (edges.length >= maxEdges) break;

      const subjectValue = normEntity(c.subject);
      const fieldValue = normEntity(c.value);

      // Edge counts if ONE of the two sides is on the current front.
      const matchesSubject = current.has(subjectValue);
      const matchesValue = current.has(fieldValue);
      if (!matchesSubject && !matchesValue) continue;

      // Do not record the same statement twice if both sides fit.
      if (edges.some((k) => k.claim.id === c.id)) continue;

      edges.push({ von: subjectValue, praedikat: c.predicate, nach: fieldValue, claim: c, schritt: step });
      if (c.episodeId) episodesIds.add(c.episodeId);

      // The other side is the next node.
      const regarding = matchesSubject ? fieldValue : subjectValue;
      if (regarding && !visited.has(regarding)) {
        visited.add(regarding);
        nextFront.push(regarding);
      }
    }

    front = nextFront;
  }

  return {
    einstieg: entry,
    kanten: edges,
    knoten: [...visited],
    episodenIds: [...episodesIds],
  };
}

/*
 * Same normalization as normEntitaet(), but in SQL — so that the value side of an edge can be
 * compared directly in the database and not all claims have to migrate to node.
 */
const valueKey = sql<string>`lower(regexp_replace(btrim(${claimsTable.value}), '\\s+', '_', 'g'))`;

/** Claims related to one of the wanted entities – on both sides. */
async function claimsUm(keyValue: string[], limitValue: number): Promise<Claim[]> {
  if (keyValue.length === 0) return [];
  keyValue = aliasKey(keyValue);
  return db
    .select()
    .from(claimsTable)
    .where(or(inArray(claimsTable.subject, keyValue), inArray(valueKey, keyValue)))
    .orderBy(desc(claimsTable.confidence), desc(claimsTable.observedAt))
    .limit(limitValue);
}

/**
 * Which of the candidates are actually nodes in the graph? Consciously, just exact hits on the
 * normalized key. A "%by%" ILIKE would also be "example" and "when" catching and orphaning the entry
 * — and the whole point of the exercise is to hit EXACTLY.
 */
export async function entryNodes(question: string): Promise<string[]> {
  const candidates = entityCandidates(question);
  if (candidates.length === 0) return [];

  /*
   * A query that returns both sides of a statement, and it would be obvious to search first about
   * the subjects and then look up the value page for each candidate. These would be two round trips
   * in a row for two candidates — and thus the advantage of the targeted entry would be used up
   * again before the first step in the graph is done.
   */
  const hits = await db
    .selectDistinct({ subjekt: claimsTable.subject, wert: valueKey })
    .from(claimsTable)
    .where(or(inArray(claimsTable.subject, aliasKey(candidates)), inArray(valueKey, aliasKey(candidates))));

  const existing = new Set<string>();
  for (const t of hits) {
    existing.add(normEntity(t.subjekt));
    if (t.wert) existing.add(normEntity(String(t.wert)));
  }

  // Maintain order of candidates: longest word sequence first.
  return candidates.filter((k) => existing.has(k)).slice(0, 4);
}

export type GraphHits = { text: string; score: number; claimId: number; kontext?: string; observedAt?: Date; sources: Claim[] };

const descriptive = new Set(["ist", "branche", "typ", "kategorie"]);

/** Attach one verified description to a verified, outgoing relation. Keep
 * both sources explicit and do not promote alternatives or sibling projects.
 * The graph walk is bounded. At its limit we cannot exclude competing edges. */
export function verifiedNeighbour(edge: GraphEdge, graph: Neighborhood): GraphEdge | undefined {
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
      projectsInText(attribute.claim.value).length ||
      attribute.nach === edge.von || attribute.nach === edge.nach || !attribute.nach) return;
  return attribute;
}

/** Keep a neighbour's descriptive attributes with their actual connecting
 * claim. Following an owner's other projects is not descriptive context. */
export function graphContext(edgeValue: GraphEdge, neighborhood: Neighborhood, sources?: Claim[]): string | undefined {
  if (edgeValue.schritt !== 2 || !descriptive.has(edgeValue.praedikat)) return;
  const connection = neighborhood.kanten.find(k => k.schritt === 1 &&
    (k.von === edgeValue.von || k.nach === edgeValue.von));
  if (!connection) return;
  const c = connection.claim;
  sources?.push(c);
  return `${c.subject.replace(/_/g, " ")} → ${c.predicate.replace(/_/g, " ")}: "${c.value}" ` +
    `(Status ${c.status}, Vertrauen ${(c.confidence * 100).toFixed(0)}%)`;
}

/**
 * Neighborhood of a question as a finished hit. Two rounds instead of a table run: first the claims
 * at the beginning, then the neighbors found, both via indexed columns.
 */
export async function graphHits(
  question: string,
  limitValue = 8,
): Promise<{ treffer: GraphHits[]; einstieg: string[]; knoten: string[]; episodenIds: number[] }> {
  try {
    const entry = await entryNodes(question);
    if (entry.length === 0) return { treffer: [], einstieg: [], knoten: [], episodenIds: [] };

    // Round 1: Direct neighborhood.
    const initial = await claimsUm(entry, 60);
    const round1 = initial.filter(c => c.status !== "retracted");
    const nah = runGraph(entry, round1, 1, 40);

    // Round 2: the detected nodes without reloading the entry points.
    const newNodes = nah.knoten.filter((k) => !entry.includes(k)).slice(0, 8);
    const adjacent = newNodes.length > 0 ? await claimsUm(newNodes, 40) : [];
    const round2 = adjacent.filter(c => c.status !== "retracted");

    const all = [...round1, ...round2];
    const neighborhood = runGraph(entry, all, 2, 24);

    const attached = new Set<number>();
    const hits: GraphHits[] = neighborhood.kanten.map((k) => {
      const c = k.claim;
      const info = initial.length < 60 && adjacent.length < 40 ? verifiedNeighbour(k, neighborhood)?.claim : undefined;
      if (info) attached.add(info.id);
      const sources = info ? [c,info] : [c];
      const direction = k.schritt === 1 ? "" : localizedCopy.directionHitsAbout(`${k.von}`);
      const status =
        c.status === "verified" ? "verifiziert"
        : c.status === "corroborated" ? localizedCopy.statusHitsMultipleSided
        : c.status === "contradicted" ? "WIDERSPRÜCHLICH"
        : c.status === "retracted" ? "zurückgezogen"
        : "unbelegt";
      return {
        claimId: c.id,
        sources,
        observedAt: c.observedAt,
        kontext: info
          ? `[Quelle #${info.id}, ${info.observedAt.toISOString()}] ${info.subject.replace(/_/g," ")} → ${info.predicate}: ${JSON.stringify(info.value)} (verifiziert, Vertrauen ${(info.confidence * 100).toFixed(0)}%)`
          : graphContext(k, neighborhood, sources),
        text:
          `[Graph${direction}] ${c.subject.replace(/_/g, " ")} → ` +
          `${c.predicate.replace(/_/g, " ")}: "${c.value}" ` +
          `(${status}, Vertrauen ${(c.confidence * 100).toFixed(0)}%)`,
        // Step 1 counts full, step 2 only half — Nearly sleeps distance.
        score: c.confidence * (k.schritt === 1 ? 1 : 0.5) * (c.status === "retracted" ? 0.2 : 1),
      };
    });

    hits.sort((a, b) => b.score - a.score);
    logger.info(
      { einstieg: entry, kanten: neighborhood.kanten.length, geladen: all.length },
      "Graph-Retrieval",
    );
    return {
      treffer: hits.filter(t => !attached.has(t.claimId)).slice(0, limitValue),
      einstieg: entry,
      knoten: neighborhood.knoten,
      episodenIds: neighborhood.episodenIds,
    };
  } catch (err) {
    // If the graph fails, the rated search remains as a way.
    logger.warn({ err }, "Graph retrieval failed — use only the rated search");
    return { treffer: [], einstieg: [], knoten: [], episodenIds: [] };
  }
}

/** Memories that hail from one of the found Entities. */
export async function memoriesToNodes(nodes: string[], limitValue = 5) {
  if (nodes.length === 0) return [];
  try {
    // Two ways to the same entity: set as a tag or named in the text.
    const conditions = aliasKey(nodes).flatMap((k) => {
      const plainText = k.replace(/_/g, " ");
      return [
        sql`${memoriesTable.tags} @> ${JSON.stringify([k])}::jsonb`,
        sql`${memoriesTable.tags} @> ${JSON.stringify([plainText])}::jsonb`,
        sql`lower(${memoriesTable.content}) like ${"%" + plainText + "%"}`,
      ];
    });
    return await db
      .select()
      .from(memoriesTable)
      .where(or(...conditions))
      .orderBy(desc(memoriesTable.importance), desc(memoriesTable.createdAt))
      .limit(limitValue);
  } catch (err) {
    logger.warn({ err }, "Memories of Graph Node Failed");
    return [];
  }
}

/** Episodes from which the found statements originate. */
export async function episodesToIds(ids: number[], limitValue = 3) {
  if (ids.length === 0) return [];
  try {
    return await db
      .select()
      .from(episodesTable)
      .where(inArray(episodesTable.id, ids.slice(0, limitValue)))
      .orderBy(desc(episodesTable.startedAt))
      .limit(limitValue);
  } catch (err) {
    logger.warn({ err }, "Episodes of Graph Node Failed");
    return [];
  }
}

// Preserve the existing module API for consumers.
export { normEntity as normEntitaet };
export { entityCandidates as entitaetskandidaten };
export type { GraphEdge as GraphKante };
export type { Neighborhood as Nachbarschaft };
export { runGraph as laufeGraph };
export { entryNodes as einstiegsknoten };
export type { GraphHits as GraphTreffer };
export { graphContext as graphKontext };
export { graphHits as graphTreffer };
export { memoriesToNodes as erinnerungenZuKnoten };
export { episodesToIds as episodenZuIds };
