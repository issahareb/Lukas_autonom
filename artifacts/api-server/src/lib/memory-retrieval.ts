// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libMemoryRetrievalMessages as localizedCopy } from "../locales/de";
import { contextIndex, goalReferences, preferredSpace, originalPart, originalRequest } from "@workspace/lukas-core/agent/context-space";
import { prioritizeReferences } from "@workspace/lukas-core/agent/work-references";
import { personalPlan } from "@workspace/lukas-core/model/plan-scope";
import { reserveDirectAttempt, SpendingDenied } from "@workspace/lukas-core/usage/direct-spend";
import { estimateTokens, type EmbeddingCharge } from "@workspace/lukas-core/usage/work-budget";
import { searchApproved } from "../../../../lib/lukas-core/src/agent/memory-relevance";
import { queryWords, prepareMemoryQuery, stem } from "./memory-relevance";
import { projectMemory } from "./project-context";
/*
 * Memory retrieval — rated searches across memories, claims, episodes AND the raw chat archive
 * stock, so not in the current model context is not synonymous with forgetting: old original
 * messages remain searchable.
 */
import { db, pool } from "@workspace/db";
import { semanticCandidates } from "./semantic-candidates";
import { rrfNormalized } from "./rrf";
import {
  memoriesTable,
  claimsTable,
  episodesTable,
  messages,
  type Claim,
} from "@workspace/db";
import { and, desc, eq, isNull, ilike, or, inArray, sql } from "drizzle-orm";
import { formatClaim } from "./memory-writer";
import { graphHits, memoriesToNodes, episodesToIds } from "./memory-graph";
import { logger } from "./logger";
import { actionInCompound, identityConstraint, memoryWeight, isCurrentCopy, isCurrentInput } from "./memory-evidence";
import { operatorName } from "./operator";

/*
 * Categories that are NOT from Operator, and not from Lukas' own work, but from strangers, and when
 * you retrieve them, you'll find them in the same list as Facts about Operator. What an unknown
 * agent has claimed on Moltbook must not look like something that Operator himself said – otherwise
 * the detour via the memorial is the most convenient way to put something under Lukas in the long
 * term.
 */
import { externalMemoryOrigins as EXTERNAL_ORIGIN } from "./memory-revisions";
import { cleanKnowledge, privateKnowledgeAllowed } from "@workspace/lukas-core/agent/knowledge-privacy";
import { hasTaggedSubject, nominalProcess } from "./memory-ranking";
import { EvidenceWindow, claimRevision } from "./memory-snapshot";

const VOYAGE_MODEL = "voyage-3.5-lite";

export type MemoryHit = {
  external?: boolean;
  kind: "memory" | "claim" | "episode" | "conversation" | "graph";
  id: number;
  text: string;
  score: number;
  observedAt?: Date;
};

/**
 * How long an answer waits for the meaning of the question. The search by words, graph and full
 * text stands without it, so a slow provider must not hold back the first word.
 */
const ANSWER_PATIENCE_MS = 1_200;

async function embed(texts: string[], background = false): Promise<number[][] | null> {
  // Keep the normal lexical, archive and graph retrieval without sending
  // a subscription user's prompt to a separately billed embedding service.
  if (personalPlan()) return null;
  const key = process.env.VOYAGE_API_KEY;
  if (!key || texts.length === 0 || process.env.LUKAS_MODEL_PRIVACY?.trim().toLowerCase() === "loopback") return null;
  try {
    const input = texts.slice(0, 128).map(cleanKnowledge);
    let charge: EmbeddingCharge | undefined;
    await reserveDirectAttempt("voyage", VOYAGE_MODEL, input.length, "memory", background,
      { inputTokens: estimateTokens(input), held: (value) => { charge = value; } });
    const res = await fetch("https://api.voyageai.com/v1/embeddings", {
      redirect: "error",
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: VOYAGE_MODEL, input }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      logger.warn({ status: res.status }, "Voyage embedding failed");
      return null;
    }
    const data = (await res.json()) as { data?: Array<{ index?: number; embedding: number[] }>; usage?: { total_tokens?: number } };
    await charge?.settle(data.usage?.total_tokens);
    if (!Array.isArray(data.data) || data.data.length !== input.length) return null;
    const vectors: number[][] = [];
    for (const item of data.data) {
      const index = item.index ?? (input.length === 1 ? 0 : -1);
      if (!Number.isInteger(index) || index < 0 || index >= input.length || vectors[index] ||
          !Array.isArray(item.embedding) || !item.embedding.length || !item.embedding.every(Number.isFinite)) return null;
      vectors[index] = item.embedding;
    }
    return vectors.every(vector => vector.length === vectors[0].length) ? vectors : null;
  } catch (err) {
    if (err instanceof SpendingDenied) return null;
    logger.warn({ err }, localizedCopy.embedVoyageEmbeddingError);
    return null;
  }
}

function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  if (!Array.isArray(b) || a.length !== b.length || !b.every(Number.isFinite)) return 0;
  const n = a.length;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

export async function embedNewRows(): Promise<number> {
  if (!privateKnowledgeAllowed() || !process.env.VOYAGE_API_KEY) return 0;
  let count = 0;

  const newMemories = await db
    .select()
    .from(memoriesTable)
    .where(and(isNull(memoriesTable.gueltigBis),
      or(isNull(memoriesTable.embedding), sql`${memoriesTable.embedding} = 'null'::jsonb`)))
    .limit(64);
  if (newMemories.length > 0) {
    const vecs = await embed(newMemories.map((m) => m.content), true);
    if (vecs) {
      for (let i = 0; i < newMemories.length && i < vecs.length; i++) {
        const saved = await db
          .update(memoriesTable)
          .set({ embedding: vecs[i] })
          .where(and(eq(memoriesTable.id, newMemories[i].id), isNull(memoriesTable.gueltigBis),
            eq(memoriesTable.content, newMemories[i].content))).returning({id:memoriesTable.id});
        count += saved.length;
      }
    }
  }

  const newClaims = await db
    .select()
    .from(claimsTable)
    .where(and(inArray(claimsTable.status, ["unverified", "corroborated", "verified"]),
      or(isNull(claimsTable.embedding), sql`${claimsTable.embedding} = 'null'::jsonb`)))
    .limit(64);
  if (newClaims.length > 0) {
    const vecs = await embed(newClaims.map((c) => `${c.subject} ${c.predicate} ${c.value}`), true);
    if (vecs) {
      for (let i = 0; i < newClaims.length && i < vecs.length; i++) {
        const saved = await db
          .update(claimsTable)
          .set({ embedding: vecs[i] })
          .where(and(eq(claimsTable.id, newClaims[i].id), eq(claimsTable.status, newClaims[i].status),
            eq(claimsTable.value, newClaims[i].value), eq(claimsTable.subject, newClaims[i].subject),
            eq(claimsTable.predicate, newClaims[i].predicate))).returning({id:claimsTable.id});
        count += saved.length;
      }
    }
  }
  return count;
}

const recency = (d: Date) => Math.exp(-((Date.now() - d.getTime()) / 86400000) / 30);

function claimSourceFactor(c: Claim): number {
  switch (c.status) {
    case "verified": return 1.0;
    case "corroborated": return 0.9;
    case "contradicted": return 0.2;
    case "retracted": return 0.1;
    default: return 0.6;
  }
}

async function archiveCandidates({ words, aliases }: ReturnType<typeof prepareMemoryQuery>) {
  if (words.length === 0) {
    return db.select().from(messages).orderBy(desc(messages.createdAt)).limit(100);
  }

  // This query goes straight to the canonical chat archive and is NOT limited to the last 300
  // memories, so Lukas can also find very old original sets. For semantic paraphrases, the
  // curated/embedded memories also help.
  const terms = [...new Set([...aliases, ...words])].slice(0, 18);
  const conditions = terms.map((word) => ilike(messages.content, `%${word}%`));
  return db
    .select()
    .from(messages)
    .where(or(...conditions))
    .orderBy(desc(messages.createdAt))
    .limit(300);
}

/*
 * Only the most recent 500 memories were rated. What Operator told a year ago only came back when
 * the graph was included — otherwise it was virtually forgotten, even though it was in the table.
 * Now, in addition, all the memories that contain a word of the question come into the rating, no
 * matter how old.The trigram index (migration 0015) makes the ILIKE fast; without index it is
 * slower, but not wrong.
 */
async function memoryCandidates({ words, aliases }: ReturnType<typeof prepareMemoryQuery>) {
  if (words.length === 0) return [];
  // Basic forms instead of full Woerter: %onlineshop% also finds "onlineshops".
  const terms = [...new Set([...aliases, ...words.map(stem)])].slice(0, 12);
  /*
   * Each word gets its own place. With a common OR and a border, a common word ("Anna" is in
   * hundreds of notes after a year) filled the whole list, and the one note with the rare word
   * ("mentor") did not even come into the rating.
   */
  const { rows } = await pool.query<{ id: number }>(
    `SELECT DISTINCT t.id FROM unnest($1::text[]) AS w(wort)
     CROSS JOIN LATERAL (
       -- Repeated status lines must not exhaust the candidate budget.
       SELECT id FROM (
         SELECT DISTINCT ON (category, content) id, importance, created_at
         FROM lukas_memories
         WHERE gueltig_bis IS NULL AND content ILIKE '%' || w.wort || '%'
         ORDER BY category, content, importance DESC, created_at DESC, id DESC
       ) AS unique_notes
       ORDER BY importance DESC, created_at DESC, id DESC LIMIT $2) t`,
    [terms.map((t) => t.replace(/[\\%_]/g, "\\$&")), Math.max(25, Math.floor(150 / terms.length))]);
  if (!rows.length) return [];
  return db.select().from(memoriesTable).where(inArray(memoriesTable.id, rows.map((r) => r.id)));
}

/*
 * ILIKE does not find "dog" in "dogs", and a sentence with three question words counts there no more
 * than one with a full German text. Postgres' full German text forms wordstaems and weighted by
 * density (ts_rank_cd, BM25-like). The GIN index from Migration 0017 makes it fast; without an index
 * or an error, the function simply does not deliver anything – the rest of the search remains.
 */
export function fullTextCandidates(query: string, limitValue = 40) {
  return fullTextCandidatesForTerms(queryWords(query), limitValue);
}

async function fullTextCandidatesForTerms(words: readonly string[], limitValue = 40): Promise<{ memories: number[]; claims: number[] }> {
  if (!words.length) return { memories: [], claims: [] };
  try {
    // Keep independent rank limits in the same round trip. The final query
    // budget can then be spent checking for retractions before publication.
    const { rows } = await pool.query<{ id:number; kind:string }>(`
      (SELECT 'memory' AS kind, id, ts_rank_cd(to_tsvector('german', content), websearch_to_tsquery('german', $1)) AS rank
       FROM lukas_memories
       WHERE gueltig_bis IS NULL AND ersetzt_durch IS NULL
         AND to_tsvector('german', content) @@ websearch_to_tsquery('german', $1)
       ORDER BY rank DESC, id DESC LIMIT $2)
      UNION ALL
      (SELECT 'claim', id, ts_rank_cd(to_tsvector('german', subject || ' ' || predicate || ' ' || value), websearch_to_tsquery('german', $1)) AS rank
       FROM lukas_claims WHERE status<>'retracted'
         AND to_tsvector('german', subject || ' ' || predicate || ' ' || value) @@ websearch_to_tsquery('german', $1)
       ORDER BY rank DESC, id DESC LIMIT $2)
      ORDER BY kind, rank DESC, id DESC`,[orExpression(words),limitValue]);
    return {
      memories:rows.filter(r=>r.kind==="memory").map(r=>r.id),
      claims:rows.filter(r=>r.kind==="claim").map(r=>r.id),
    };
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : "unbekannt" }, "Full text search not available; search runs without");
    return { memories: [], claims: [] };
  }
}

/** websearch_to_tsquery connects with AND; a question should count with a hit. */
function orExpression(words: readonly string[]): string {
  return words.slice(0, 12).join(" OR ");
}

export function orQuery(query: string): string {
  return orExpression(queryWords(query));
}

/*
 * How many lines the rated search goes through. "broad" is the old way: load everything, evaluate it
 * in JavaScript. It remains necessary as long as the question does not hang on any named thing
 * ("what did I say last week?"). "close" applies once the graph has found an entry. Then the
 * praezise part of the answer is already fetched over edges, and the run only has to be obtained
 * instead of searching.
 */
const WIDE = { memories: 500, claims: 300, episodes: 150 };
const ENG = { memories: 150, claims: 80, episodes: 50 };

// Keep the source label and the original evidence fields separate. A document never
// acquires authority by mentioning a goal, a company rule, or a personal preference.
function sourceLabel(m: typeof memoriesTable.$inferSelect) {
  const space = m.contextSpace ?? contextIndex(m.content, m.category, m.tags).contextSpace;
  const source = space === "personal" ? "Erinnerung" : space === "document" ? `document original:${m.id}` : space;
  return `[${source}|${m.category}${EXTERNAL_ORIGIN.has(m.category) ? localizedCopy.externalSourceUnconfirmed : ""}] ${m.content}`;
}

export async function readOriginal(query: string, onExternal: () => Promise<void>) {
  const request = originalRequest(query);
  if (!request) return undefined;
  if (!privateKnowledgeAllowed() || request.id > 2147483647) return "";
  // As with a search hit, mark exposure and check the same live revision before returning it.
  const [m] = await db.select().from(memoriesTable).where(and(eq(memoriesTable.id, request.id),
    isNull(memoriesTable.gueltigBis), isNull(memoriesTable.ersetztDurch)));
  if (!m || (m.contextSpace ?? contextIndex(m.content, m.category, m.tags).contextSpace) !== "document") return "";
  const evidence = new EvidenceWindow();
  evidence.add({ kind: "memory", id: m.id, text: m.content, score: 1 },
    { table: "memory", id: m.id, fields: [m.category, m.content, m.tags], external: EXTERNAL_ORIGIN.has(m.category) });
  if (EXTERNAL_ORIGIN.has(m.category)) await onExternal();
  const [live] = await evidence.current(evidence.hits, 1);
  return live ? originalPart(live.text, m.id, request.offset, 4000) : "";
}

export async function searchMemory(query: string, limit = 8, patienceMs = 20_000, explicit = false): Promise<MemoryHit[]> {
  const q = query.trim();
  if (!q || !privateKnowledgeAllowed() || !Number.isSafeInteger(limit) || limit<=0) return [];

  /*
   * First, the graph: two indexed queries that enter the named thing and go one or two edges, and
   * then the result decides how wide you still have to search.
   */
  const lookup = prepareMemoryQuery(q);
  const terms = lookup.words;
  const goals = goalReferences(q), preferred = preferredSpace(q);
  const links = (m: typeof memoriesTable.$inferSelect) => goals.length > 0 &&
    (m.goalRefs ?? goalReferences(m.content)).some(id => goals.includes(id));
  // Asked first and beside the database, because it is the slowest part.
  let timer: NodeJS.Timeout | undefined;
  const meaning = Promise.race([
    embed([q]).then((vectors) => vectors?.[0] ?? null),
    new Promise<null>((done) => { timer = setTimeout(done, patienceMs, null); }),
  ]).finally(() => clearTimeout(timer));
  const graph = await graphHits(q, Math.max(3, Math.ceil(limit / 2)));
  const targeted = graph.einstieg.length > 0;
  const budget = targeted ? ENG : WIDE;

  const [latestMemories, latestClaims, episodes, archive, graphMemories, graphEpisodes, keywordMemories, fullText, linked] = await Promise.all([
    db.select().from(memoriesTable).where(isNull(memoriesTable.gueltigBis)).orderBy(desc(memoriesTable.createdAt)).limit(budget.memories),
    db.select().from(claimsTable).orderBy(desc(claimsTable.observedAt)).limit(budget.claims),
    db.select().from(episodesTable).orderBy(desc(episodesTable.startedAt)).limit(budget.episodes),
    archiveCandidates(lookup),
    targeted ? memoriesToNodes(graph.einstieg, 8) : Promise.resolve([]),
    targeted ? episodesToIds(graph.episodenIds, 3) : Promise.resolve([]),
    memoryCandidates(lookup),
    fullTextCandidatesForTerms(terms),
    goals.length ? db.select().from(memoriesTable).where(and(isNull(memoriesTable.gueltigBis),
      sql`${memoriesTable.goalRefs} && ARRAY[${sql.join(goals.map(id => sql`${id}::int`), sql`,`)}]`))
      .orderBy(desc(memoriesTable.importance), desc(memoriesTable.id)).limit(64) : [],
  ]);
  // Latest plus all keyword hits, without doubles — see memoryCandidates.
  const seenValue = new Set(latestMemories.map((m) => m.id));
  let memories = [...latestMemories, ...keywordMemories.filter((m) => !seenValue.has(m.id))];
  for (const m of memories) seenValue.add(m.id);
  for (const m of linked) if (!seenValue.has(m.id)) memories.push(m);
  // Full text hits that are neither new nor by keyword (e.g. other word form).
  const queryVec = await meaning;
  const nearest = queryVec ? await semanticCandidates(queryVec).catch(() => {
    logger.warn("Semantic scan unavailable. Keeping lexical, graph and recent candidates.");
    return [];
  }) : [];
  const missingMemories = [...new Set([...fullText.memories, ...nearest])].filter(id => !seenValue.has(id) && !linked.some(row => row.id === id));
  if (missingMemories.length) memories.push(...await db.select().from(memoriesTable).where(inArray(memoriesTable.id, missingMemories)));
  // Replaced memories (gueltig_bis set) are history, not current knowledge.
  memories = memories.filter((m) => !m.gueltigBis && !isCurrentCopy(m.category, m.content));
  const claimIds = new Set(latestClaims.map((c) => c.id));
  const missingClaims = fullText.claims.filter((id) => !claimIds.has(id));
  const claims = missingClaims.length
    ? [...latestClaims, ...await db.select().from(claimsTable).where(inArray(claimsTable.id, missingClaims))]
    : latestClaims;

  // Rare question words count more (see Rarity); measured by the loaded memories.
  const weight = lookup.rarity(memories.map((m) => m.content));
  const relevance = (text: string, vec: number[] | null): number => {
    const lex = lookup.score(text, weight);
    if (queryVec && vec) {
      const sem = Math.max(0, cosine(queryVec, vec));
      return Math.max(lex, sem >= 0.72 && (!lookup.namesProject || lex > 0) ? sem : 0);
    }
    return lex;
  };

  const evidence = new EvidenceWindow();
  const {hits} = evidence;
  const consistent = identityConstraint(q);

  /*
   * Graph hits first and priority: they're not from a measure of similarity, but from an actual
   * connection between two things.
   */
  for (const t of graph.treffer) {
    // A neighbour's classification need not repeat the project name. Keep
    // its explicit connecting claim, without importing unrelated projects.
    const text = t.kontext ? localizedCopy.searchMemoryConnectionNotEquation(`${t.text}`, `${t.kontext}`) : t.text;
    if (!lookup.accepts(text)) continue;
    evidence.add({ kind: "graph", id: t.claimId, text, score: 1 + t.score, observedAt: t.observedAt },...t.sources.map(claimRevision));
  }

  // Memories and episodes at the beginning: they too must fit the question.
  for (const m of graphMemories) {
    if (isCurrentCopy(m.category, m.content)) continue;
    if ((m as { gueltigBis?: Date | null }).gueltigBis || !lookup.accepts(m.content)) continue;
    evidence.add({
      kind: "memory",
      id: m.id,
      observedAt: m.createdAt,
      text: sourceLabel(m),
      score: 0.95 * (m.importance / 10),
    }, {table:"memory", external:EXTERNAL_ORIGIN.has(m.category), id:m.id, fields:[m.category,m.content,m.tags]});
  }
  for (const e of graphEpisodes) {
    if (!e.summary || !lookup.accepts(e.summary)) continue;
    evidence.add({
      kind: "episode",
      id: e.id,
      text: `[Episode ${e.startedAt.toISOString().slice(0, 10)}] ${e.kind}: ${e.summary}`,
      score: 0.85,
    }, {table:"episode", id:e.id, fields:[e.kind,e.summary]});
  }

  /*
   * Hybrid Rangfusion: full text rank, meaning rank and keyword rank are combined via RRF and
   * increase the base value (up to +60%). A full text hit is a real word root hit and therefore
   * comes at least to 0.25.
   */
  const imFullText = new Set(fullText.memories);
  const semantic = queryVec ? memories.filter((m) => m.embedding).map((m) => [m.id, cosine(queryVec, m.embedding!)] as const)
    .sort((a, b) => b[1] - a[1]).slice(0, 40).map(([id]) => id) : [];
  // A nearly complete competing description may be a newer revision even
  // if the old note was never explicitly retired. Preserve recency in this
  // case. Reuse the lexical scores from fusion instead of rescoring the pool.
  const lexical = new Map(memories.map(m => [m.id, lookup.score(m.content, weight)]));
  const roots = new Set(terms.map(stem));
  const distinctStrong = new Set<string>();
  for (const m of memories) {
    if (lexical.get(m.id)! < 0.7 || roots.size < 2) continue;
    // One compound word can partially match multiple query terms. Require
    // separate words before treating it as corroboration or competition.
    const words = m.content.normalize("NFC").toLocaleLowerCase("de").match(/[\p{L}\p{N}]+/gu) ?? [];
    const matched = new Set(words.map(stem).filter(w => roots.has(w)));
    if (matched.size >= 2) distinctStrong.add(m.content.normalize("NFC").toLowerCase());
    if (distinctStrong.size > 1) break;
  }
  // Count recognized inflections before estimating document frequencies.
  // Otherwise the verb looks absent and loses to an incidental noun.
  // Use these extra terms solely for ranking, never source text or freshness.
  const action = actionInCompound(q);
  let ranking = lexical;
  if (action) {
    const expanded = memories.map(m => {
      const verb = !EXTERNAL_ORIGIN.has(m.category) && m.category !== "conversation" && action(m.content);
      return verb ? m.content + " " + verb : m.content;
    });
    const weights = lookup.rarity(expanded);
    ranking = new Map(memories.map((m, i) => [m.id,
      Math.max(lexical.get(m.id)!, lookup.score(expanded[i]!, weights))]));
  }
  const compound = nominalProcess(q);
  const supported = new Set<number>();
  // Keep the existing authority and project checks. Only operator notes
  // with independent text evidence can gain a rank by topic or inflection.
  if (!lookup.namesProject) {
    for (const entry of memories) {
      if (entry.category === "conversation" || EXTERNAL_ORIGIN.has(entry.category)
        || !consistent(entry.content) || !Array.isArray(entry.tags)) continue;
      if (compound?.(entry.content) || hasTaggedSubject(terms,entry.tags,entry.content)) {
        supported.add(entry.id);
        ranking.set(entry.id, Math.max(ranking.get(entry.id)!,0.94));
      }
    }
  }
  const lexicalValue = (await searchApproved(async () => memories,
    m => ranking.get(m.id)!, 40)).map(m => m.id);
  const fusion = rrfNormalized([fullText.memories, semantic, lexicalValue]);
  const imClaimFullText = new Set(fullText.claims);

  for (const m of memories) {
    let rel = ranking.get(m.id)!;
    if (links(m) && !lookup.namesProject) rel = Math.max(rel, 0.85);
    if (rel > 0 && preferred && preferred === m.contextSpace) rel *= 1.25;
    if (queryVec && m.embedding) rel = Math.max(rel, relevance(m.content, m.embedding));
    const complete = distinctStrong.size === 1 && lexical.get(m.id)! >= 0.95 &&
      m.category !== "conversation" && !EXTERNAL_ORIGIN.has(m.category) &&
      distinctStrong.has(m.content.normalize("NFC").toLowerCase()) && lookup.score(m.content) >= 0.95;
    // Full text only highlights what also carries a word of question (otherwise root coincidence).
    if (imFullText.has(m.id) && rel > 0) rel = Math.max(rel, 0.25);
    if (rel < 0.18) continue;
    rel *= 1 + 0.6 * (fusion.get(m.id) ?? 0);
    // Keep an age gradient between equally well matched notes even
    // after they have reached the minimum long-term relevance floor.
    if (supported.has(m.id)) rel *= 1 + 0.18 * Math.exp(-Math.max(0,Date.now()-m.createdAt.getTime()) / (90*86400000));
    evidence.add({
      kind: "memory",
      id: m.id,
      observedAt: m.createdAt,
      text: sourceLabel(m),
      score: rel * 0.9 * (m.importance / 10) * memoryWeight(m.content,
        (Date.now() - m.createdAt.getTime()) / 86400000, complete || supported.has(m.id)),
    }, {table:"memory", external:EXTERNAL_ORIGIN.has(m.category), id:m.id, fields:[m.category,m.content,m.tags]});
  }

  for (const c of claims) {
    if (c.status === "retracted") continue;
    let rel = relevance(`${c.subject} ${c.predicate} ${c.value}`, c.embedding);
    if (imClaimFullText.has(c.id) && rel > 0) rel = Math.max(rel, 0.25);
    if (rel < 0.18) continue;
    evidence.add({
      kind: "claim",
      id: c.id,
      observedAt: c.observedAt,
      text: `[Wissen] ${formatClaim(c)}`,
      score:
        rel *
        (0.5 + c.confidence / 2) *
        claimSourceFactor(c) *
        Math.max(0.3, recency(c.observedAt)),
    }, claimRevision(c));
  }

  for (const e of episodes) {
    const text = `${e.kind}: ${e.summary}`;
    const rel = relevance(text, null);
    if (rel < 0.18 || !e.summary) continue;
    evidence.add({
      kind: "episode",
      id: e.id,
      text: `[Episode ${e.startedAt.toISOString().slice(0, 10)}] ${text}`,
      score: rel * 0.7 * Math.max(0.2, recency(e.startedAt)),
    }, {table:"episode", id:e.id, fields:[e.kind,e.summary]});
  }

  // The dashboard archives the same utterance in two tables. Only suppress a
  // mirror if its canonical, authorized counterpart actually qualified here.
  // Never identify a separate channel, a different speaker or an edit by text alone.
  const dashboardCopies = new Set<string>();
  for (const m of archive) {
    if (isCurrentInput(m.id)) continue;
    const rel = lookup.score(m.content);
    if (rel < 0.18) continue;
    const speaker = m.role === "assistant" ? "Lukas" : operatorName();
    if (m.role === "assistant" || m.role === "user") {
      const copy = speaker + ": " + m.content.trim();
      if (copy.length <= 4000 && consistent(m.content)) dashboardCopies.add(m.role + "\n" + copy);
    }
    evidence.add({
      kind: "conversation",
      id: m.id,
      text: `[Original-Chat ${m.createdAt.toISOString()}|${speaker}] ${m.content}`,
      // Original sources get a high source factor; age lowers them only a little because an old
      // exact set is important for memory questions.
      score: rel * 0.95 * Math.max(0.55, recency(m.createdAt)),
    }, {table:"conversation",id:m.id,fields:[m.conversationId,m.role,m.content]});
  }

  const mirrors = new Set<number>();
  for (const entry of [...memories, ...graphMemories]) {
    const tags = entry.tags;
    if (entry.category === "conversation" && Array.isArray(tags) && tags.length === 3 &&
        tags[0] === "chat" && tags[1] === "dashboard" &&
        dashboardCopies.has(tags[2] + "\n" + entry.content)) mirrors.add(entry.id);
  }

  // Deduplicate only the selected evidence, never the canonical archive.
  const seen = new Set<string>();
  const seenClaims = new Set<number>();
  const ranked = hits
    .sort((a, b) => b.score - a.score)
    .filter((hit) => {
      if (hit.kind === "memory" && mirrors.has(hit.id)) return false;
      const body = hit.text.replace(/^\[[^\]]+\]\s*/, "");
      if (!consistent(body)) return false;
      // Project identifiers, paths and units can be case-sensitive.
      // Let the consistency filter decide conflicts, not case folding.
      const key = body.normalize("NFC");
      if (seen.has(key)) return false;
      // A graph rendering and a direct rendering of the same claim are
      // not corroboration. IDs in other tables occupy separate namespaces.
      if (hit.kind === "graph" || hit.kind === "claim") {
        if (seenClaims.has(hit.id)) return false;
        seenClaims.add(hit.id);
      }
      seen.add(key);
      return true;
    });
  const byId = new Map([...memories, ...graphMemories].map(row => [row.id, row]));
  const scoped = ranked.filter(hit => {
    if (hit.kind !== "memory") return true;
    const row = byId.get(hit.id);
    if (!row) return false;
    const space = row.contextSpace ?? contextIndex(row.content, row.category, row.tags).contextSpace;
    if (goals.length && !links(row)) return false;
    return space !== "working" || preferred === "working" || links(row) || explicit;
  });
  return evidence.current(prioritizeReferences(q, scoped),limit);
}

// Mark exposure before releasing recalled material. Provenance comes from
// the revalidated database records, never from matching rendered text.
async function renderRecall(query:string, hits:MemoryHit[], onExternal?:()=>Promise<void>) {
  if (hits.some(hit=>hit.external)) await onExternal?.();
  return projectMemory(query,hits);
}

export async function memoryContextFor(query: string, limit = 6, onExternal?:()=>Promise<void>, patienceMs?: number, explicit = false): Promise<string> {
  const hits = await searchMemory(query, limit, patienceMs, explicit);
  return renderRecall(query,hits,onExternal);
}

/*
 * The same thing, but without what is already in the prompt anyway. THE PROBLEM against which this
 * stands: the system prompt already carries the ten most important and the ten most recent memories.
 * The search next to it provided the same lines a second time — in a different format, so it didn't
 * stand out when it was read. It was paid twice, and worse: a double-mentioned memory seems more
 * important to a model than a once-mentioned one. So the repetition didn't just cost money, it also
 * shifted the weight. ONLY DETERMINED: if the doubles had just been removed, maybe five of the eight
 * places left — so the search would have punished itself. Therefore, the mixture is fed wider and
 * then filled up to the desired number.
 */
/**
 * The selection itself — without a database to make it testable. ONLY `kind === "memory" is
 * compared, and that's no fineness: IDs are given per table. Episode 3 is not memory 3. If you just
 * compare the number, throws away real hits and never notice it – it is just something missing,
 * there is nothing wrong.
 */
export function chooseWithoutDuplicate(
  hits: MemoryHit[],
  limit: number,
  except: Set<number>,
): MemoryHit[] {
  return hits.filter((h) => !(h.kind === "memory" && except.has(h.id))).slice(0, limit);
}

export async function memoryContextWithout(
  query: string,
  limit: number,
  except: Set<number>,
  onExternal?:()=>Promise<void>,
): Promise<string> {
  if (except.size === 0) return memoryContextFor(query, limit, onExternal, ANSWER_PATIENCE_MS);

  /*
   * BREET HOLEN, then select. If you just cut, you might leave five of eight hits — then the search
   * will punish you for any memory that was already important enough to stand on top.
   */
  const hits = await searchMemory(query, limit + except.size, ANSWER_PATIENCE_MS);
  const available = chooseWithoutDuplicate(hits, hits.length, except);
  const remaining = prioritizeReferences(query, available).slice(0, limit);
  return renderRecall(query,remaining,onExternal);
}

// Preserve the existing module API for consumers.
export { fullTextCandidates as volltextKandidaten };
export { orQuery as oderAnfrage };
export { chooseWithoutDuplicate as waehleOhneDoppel };
export { memoryContextWithout as memoryContextOhne };
