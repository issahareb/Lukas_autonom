// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { prioritizeReferences } from "@workspace/lukas-core/agent/work-references";
import { sucheFreigegeben } from "../../../../lib/lukas-core/src/agent/memory-relevance";
import { queryWords, lexicalRelevance, relevantEnough, grundform, seltenheit } from "./memory-relevance";
import { projekteImText } from "./projekt-aliasse";
import { projektGedachtnis } from "./projekt-kontext";
/*
 * Memory-Retrieval — bewertete Suche ueber Memories, Claims, Episoden UND den
 * rohen Chat-Archivbestand. Damit ist "nicht im aktuellen Modellkontext" nicht
 * gleichbedeutend mit "vergessen": alte Originalnachrichten bleiben suchbar.
 */
import { db, pool } from "@workspace/db";
import { rrfNormiert } from "./rrf";
import {
  memoriesTable,
  claimsTable,
  episodesTable,
  messages,
  type Claim,
} from "@workspace/db";
import { desc, eq, isNull, ilike, or, inArray } from "drizzle-orm";
import { formatClaim } from "./memory-writer";
import { graphTreffer, erinnerungenZuKnoten, episodenZuIds } from "./memory-graph";
import { logger } from "./logger";
import { actionInCompound, identityConstraint, memoryWeight, isCurrentCopy, isCurrentInput } from "./memory-evidence";
import { betreiberName } from "./betreiber";

/*
 * Kategorien, deren Inhalt NICHT von Betreiber und nicht aus Lukas' eigener Arbeit
 * stammt, sondern von Fremden.
 *
 * Beim Abruf landen Erinnerungen in derselben Liste wie Fakten ueber Betreiber. Was
 * ein unbekannter Agent auf Moltbook behauptet hat, darf dort nicht so
 * aussehen wie etwas, das Betreiber selbst gesagt hat — sonst ist der Umweg ueber
 * das Gedaechtnis der bequemste Weg, Lukas langfristig etwas unterzuschieben.
 */
const FREMDE_HERKUNFT = new Set(["moltbook"]);

const VOYAGE_MODEL = "voyage-3.5-lite";

export type MemoryHit = {
  kind: "memory" | "claim" | "episode" | "conversation" | "graph";
  id: number;
  text: string;
  score: number;
  observedAt?: Date;
};

async function embed(texts: string[]): Promise<number[][] | null> {
  const key = process.env.VOYAGE_API_KEY;
  if (!key || texts.length === 0) return null;
  try {
    const res = await fetch("https://api.voyageai.com/v1/embeddings", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: VOYAGE_MODEL, input: texts.slice(0, 128) }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      logger.warn({ status: res.status }, "Voyage-Embedding fehlgeschlagen");
      return null;
    }
    const data = (await res.json()) as { data?: Array<{ embedding: number[] }> };
    return data.data?.map((d) => d.embedding) ?? null;
  } catch (err) {
    logger.warn({ err }, "Voyage-Embedding Fehler");
    return null;
  }
}

function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

export async function embedNewRows(): Promise<number> {
  if (!process.env.VOYAGE_API_KEY) return 0;
  let count = 0;

  const newMemories = await db
    .select()
    .from(memoriesTable)
    .where(isNull(memoriesTable.embedding))
    .limit(64);
  if (newMemories.length > 0) {
    const vecs = await embed(newMemories.map((m) => m.content));
    if (vecs) {
      for (let i = 0; i < newMemories.length && i < vecs.length; i++) {
        await db
          .update(memoriesTable)
          .set({ embedding: vecs[i] })
          .where(eq(memoriesTable.id, newMemories[i].id));
        count++;
      }
    }
  }

  const newClaims = await db
    .select()
    .from(claimsTable)
    .where(isNull(claimsTable.embedding))
    .limit(64);
  if (newClaims.length > 0) {
    const vecs = await embed(newClaims.map((c) => `${c.subject} ${c.predicate} ${c.value}`));
    if (vecs) {
      for (let i = 0; i < newClaims.length && i < vecs.length; i++) {
        await db
          .update(claimsTable)
          .set({ embedding: vecs[i] })
          .where(eq(claimsTable.id, newClaims[i].id));
        count++;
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

async function archiveCandidates(query: string) {
  const words = queryWords(query);
  if (words.length === 0) {
    return db.select().from(messages).orderBy(desc(messages.createdAt)).limit(100);
  }

  // Diese Query geht direkt auf das kanonische Chat-Archiv und ist NICHT auf
  // die letzten 300 Erinnerungen beschraenkt. Dadurch kann Lukas auch sehr alte
  // Originalsaetze wiederfinden. Fuer semantische Paraphrasen helfen zusaetzlich
  // die kuratierten/embedded Memories.
  const terms = [...new Set([...projekteImText(query).flatMap(p => p.aliases), ...words])].slice(0, 18);
  const conditions = terms.map((word) => ilike(messages.content, `%${word}%`));
  return db
    .select()
    .from(messages)
    .where(or(...conditions))
    .orderBy(desc(messages.createdAt))
    .limit(300);
}

/*
 * ALTE ERINNERUNGEN PER STICHWORT.
 *
 * Bewertet wurden nur die neuesten 500 Erinnerungen. Was Betreiber vor einem Jahr
 * erzaehlt hat, kam nur noch zurueck, wenn der Graph zufaellig einen Einstieg
 * fand — sonst war es praktisch vergessen, obwohl es in der Tabelle stand.
 *
 * Jetzt kommen zusaetzlich alle Erinnerungen in die Bewertung, die ein Wort
 * der Frage enthalten, egal wie alt. Der Trigramm-Index (Migration 0015) macht
 * das ILIKE schnell; ohne Index ist es langsamer, aber nicht falsch.
 */
async function memoryCandidates(query: string) {
  const words = queryWords(query);
  if (words.length === 0) return [];
  // Grundformen statt voller Woerter: %onlineshop% findet auch "Onlineshops".
  const terms = [...new Set([...projekteImText(query).flatMap(p => p.aliases), ...words.map(grundform)])].slice(0, 12);
  /*
   * Jedes Wort bekommt eigene Plaetze. Mit einem gemeinsamen ODER und einer
   * Grenze fuellte ein haeufiges Wort ("Anna" steht nach einem Jahr in
   * hunderten Notizen) die ganze Liste, und die eine Notiz mit dem seltenen
   * Wort ("Mentor") kam gar nicht erst in die Bewertung.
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
 * VOLLTEXT MIT WORTSTAMM (Teil der hybriden Suche).
 *
 * ILIKE findet "Hund" nicht in "Hunden", und ein Satz mit drei Fragewoertern
 * zaehlt dort nicht mehr als einer mit einem. Postgres' deutscher Volltext
 * bildet Wortstaemme und gewichtet nach Dichte (ts_rank_cd, BM25-artig). Der
 * GIN-Index aus Migration 0017 macht es schnell; ohne Index oder bei einem
 * Fehler liefert die Funktion einfach nichts — die uebrige Suche bleibt.
 */
export async function volltextKandidaten(query: string, grenze = 40): Promise<{ memories: number[]; claims: number[] }> {
  if (!queryWords(query).length) return { memories: [], claims: [] };
  try {
    const [m, c] = await Promise.all([
      pool.query<{ id: number }>(`SELECT id FROM lukas_memories
        WHERE gueltig_bis IS NULL AND to_tsvector('german', content) @@ websearch_to_tsquery('german', $1)
        ORDER BY ts_rank_cd(to_tsvector('german', content), websearch_to_tsquery('german', $1)) DESC LIMIT $2`, [oderAnfrage(query), grenze]),
      pool.query<{ id: number }>(`SELECT id FROM lukas_claims
        WHERE to_tsvector('german', subject || ' ' || predicate || ' ' || value) @@ websearch_to_tsquery('german', $1)
        ORDER BY ts_rank_cd(to_tsvector('german', subject || ' ' || predicate || ' ' || value), websearch_to_tsquery('german', $1)) DESC LIMIT $2`, [oderAnfrage(query), grenze]),
    ]);
    return { memories: m.rows.map(r => r.id), claims: c.rows.map(r => r.id) };
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : "unbekannt" }, "Volltextsuche nicht verfuegbar; Suche laeuft ohne");
    return { memories: [], claims: [] };
  }
}

/** websearch_to_tsquery verknuepft mit UND; eine Frage soll schon mit einem Treffer zaehlen. */
export function oderAnfrage(query: string): string {
  return queryWords(query).slice(0, 12).join(" OR ");
}

/*
 * Wie viele Zeilen die bewertete Suche durchgeht.
 *
 * "breit" ist der alte Weg: alles laden, in JavaScript bewerten. Er bleibt
 * noetig, solange die Frage an keinem benannten Ding haengt ("was habe ich
 * letzte Woche gesagt?").
 *
 * "eng" gilt, sobald der Graph einen Einstieg gefunden hat. Dann ist der
 * praezise Teil der Antwort bereits ueber Kanten geholt, und der Durchlauf
 * muss nur noch ergaenzen statt zu suchen. Genau hier faellt die Arbeit weg.
 */
const BREIT = { memories: 500, claims: 300, episodes: 150 };
const ENG = { memories: 150, claims: 80, episodes: 50 };

export async function searchMemory(query: string, limit = 8): Promise<MemoryHit[]> {
  const q = query.trim();
  if (!q) return [];

  /*
   * Zuerst der Graph: zwei indizierte Abfragen, die beim genannten Ding
   * einsteigen und ein bis zwei Kanten weit gehen. Das Ergebnis entscheidet
   * anschliessend, wie breit ueberhaupt noch gesucht werden muss.
   */
  const graph = await graphTreffer(q, Math.max(3, Math.ceil(limit / 2)));
  const gezielt = graph.einstieg.length > 0;
  const budget = gezielt ? ENG : BREIT;

  const [neuesteMemories, neuesteClaims, episodes, archive, graphMemories, graphEpisoden, stichwortMemories, volltext] = await Promise.all([
    db.select().from(memoriesTable).where(isNull(memoriesTable.gueltigBis)).orderBy(desc(memoriesTable.createdAt)).limit(budget.memories),
    db.select().from(claimsTable).orderBy(desc(claimsTable.observedAt)).limit(budget.claims),
    db.select().from(episodesTable).orderBy(desc(episodesTable.startedAt)).limit(budget.episodes),
    archiveCandidates(q),
    gezielt ? erinnerungenZuKnoten(graph.einstieg, 8) : Promise.resolve([]),
    gezielt ? episodenZuIds(graph.episodenIds, 3) : Promise.resolve([]),
    memoryCandidates(q),
    volltextKandidaten(q),
  ]);
  // Neueste plus alle Stichworttreffer, ohne Doppelte — siehe memoryCandidates.
  const gesehen = new Set(neuesteMemories.map((m) => m.id));
  let memories = [...neuesteMemories, ...stichwortMemories.filter((m) => !gesehen.has(m.id))];
  for (const m of memories) gesehen.add(m.id);
  // Volltexttreffer, die weder neu noch per Stichwort dabei sind (z. B. andere Wortform).
  const fehlendeMemories = volltext.memories.filter((id) => !gesehen.has(id));
  if (fehlendeMemories.length) memories.push(...await db.select().from(memoriesTable).where(inArray(memoriesTable.id, fehlendeMemories)));
  // Ersetzte Erinnerungen (gueltig_bis gesetzt) sind Geschichte, kein aktuelles Wissen.
  memories = memories.filter((m) => !m.gueltigBis && !isCurrentCopy(m.category, m.content));
  const claimIds = new Set(neuesteClaims.map((c) => c.id));
  const fehlendeClaims = volltext.claims.filter((id) => !claimIds.has(id));
  const claims = fehlendeClaims.length
    ? [...neuesteClaims, ...await db.select().from(claimsTable).where(inArray(claimsTable.id, fehlendeClaims))]
    : neuesteClaims;

  const queryVec = (await embed([q]))?.[0] ?? null;

  // Seltene Fragewoerter zaehlen mehr (siehe seltenheit); gemessen an den geladenen Erinnerungen.
  const gewichtung = seltenheit(q, memories.map((m) => m.content));
  const relevance = (text: string, vec: number[] | null): number => {
    const lex = lexicalRelevance(q, text, gewichtung);
    if (queryVec && vec) {
      const sem = Math.max(0, cosine(queryVec, vec));
      return Math.max(lex, sem >= 0.72 && (!projekteImText(q).length || lex > 0) ? sem : 0);
    }
    return lex;
  };

  const hits: MemoryHit[] = [];
  const consistent = identityConstraint(q);
  const terms = queryWords(q);

  /*
   * Graph-Treffer zuerst und mit Vorrang: sie stammen nicht aus einem
   * Aehnlichkeitsmass, sondern aus einer tatsaechlich vorhandenen Verbindung
   * zwischen zwei Dingen. Das ist die staerkere Aussage.
   */
  for (const t of graph.treffer) {
    // A neighbour's classification need not repeat the project name. Keep
    // its explicit connecting claim, without importing unrelated projects.
    const text = t.kontext ? `${t.text}\n[Verbindung, keine Gleichsetzung] ${t.kontext}` : t.text;
    if (!relevantEnough(q, text)) continue;
    hits.push({ kind: "graph", id: t.claimId, text, score: 1 + t.score, observedAt: t.observedAt });
  }

  // Erinnerungen und Episoden am Einstieg: auch sie müssen zur Frage passen.
  for (const m of graphMemories) {
    if (isCurrentCopy(m.category, m.content)) continue;
    if ((m as { gueltigBis?: Date | null }).gueltigBis || !relevantEnough(q, m.content)) continue;
    hits.push({
      kind: "memory",
      id: m.id,
      text: `[Erinnerung|${m.category}${FREMDE_HERKUNFT.has(m.category) ? " — FREMDE QUELLE, unbestätigt" : ""}] ${m.content}`,
      score: 0.95 * (m.importance / 10),
    });
  }
  for (const e of graphEpisoden) {
    if (!e.summary || !relevantEnough(q, e.summary)) continue;
    hits.push({
      kind: "episode",
      id: e.id,
      text: `[Episode ${e.startedAt.toISOString().slice(0, 10)}] ${e.kind}: ${e.summary}`,
      score: 0.85,
    });
  }

  /*
   * Hybride Rangfusion: Volltextrang, Bedeutungsrang und Stichwortrang werden
   * per RRF vereint und heben den Basiswert an (bis +60 %). Ein Volltexttreffer
   * ist ein echter Wortstamm-Treffer und kommt deshalb mindestens auf 0.25.
   */
  const imVolltext = new Set(volltext.memories);
  const semantisch = queryVec ? memories.filter((m) => m.embedding).map((m) => [m.id, cosine(queryVec, m.embedding!)] as const)
    .sort((a, b) => b[1] - a[1]).slice(0, 40).map(([id]) => id) : [];
  // A nearly complete competing description may be a newer revision even
  // if the old note was never explicitly retired. Preserve recency in this
  // case. Reuse the lexical scores from fusion instead of rescoring the pool.
  const lexical = new Map(memories.map(m => [m.id, lexicalRelevance(q, m.content, gewichtung)]));
  const roots = new Set(terms.map(grundform));
  const distinctStrong = new Set<string>();
  for (const m of memories) {
    if (lexical.get(m.id)! < 0.7 || roots.size < 2) continue;
    // One compound word can partially match multiple query terms. Require
    // separate words before treating it as corroboration or competition.
    const words = m.content.normalize("NFC").toLocaleLowerCase("de").match(/[\p{L}\p{N}]+/gu) ?? [];
    const matched = new Set(words.map(grundform).filter(w => roots.has(w)));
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
      const verb = !FREMDE_HERKUNFT.has(m.category) && m.category !== "conversation" && action(m.content);
      return verb ? m.content + " " + verb : m.content;
    });
    const weights = seltenheit(q, expanded);
    ranking = new Map(memories.map((m, i) => [m.id,
      Math.max(lexical.get(m.id)!, lexicalRelevance(q, expanded[i]!, weights))]));
  }
  const lexikalisch = (await sucheFreigegeben(async () => memories,
    m => ranking.get(m.id)!, 40)).map(m => m.id);
  const fusion = rrfNormiert([volltext.memories, semantisch, lexikalisch]);
  const imClaimVolltext = new Set(volltext.claims);

  for (const m of memories) {
    let rel = ranking.get(m.id)!;
    if (queryVec && m.embedding) rel = Math.max(rel, relevance(m.content, m.embedding));
    const complete = distinctStrong.size === 1 && lexical.get(m.id)! >= 0.95 &&
      m.category !== "conversation" && !FREMDE_HERKUNFT.has(m.category) &&
      distinctStrong.has(m.content.normalize("NFC").toLowerCase()) && lexicalRelevance(q, m.content) >= 0.95;
    // Volltext hebt nur, was auch ein Wort der Frage traegt (sonst Stammzufall).
    if (imVolltext.has(m.id) && rel > 0) rel = Math.max(rel, 0.25);
    if (rel < 0.18) continue;
    rel *= 1 + 0.6 * (fusion.get(m.id) ?? 0);
    hits.push({
      kind: "memory",
      id: m.id,
      text: `[Erinnerung|${m.category}${FREMDE_HERKUNFT.has(m.category) ? " — FREMDE QUELLE, unbestätigt" : ""}] ${m.content}`,
      score: rel * 0.9 * (m.importance / 10) * memoryWeight(m.content,
        (Date.now() - m.createdAt.getTime()) / 86400000, complete),
    });
  }

  for (const c of claims) {
    if (c.status === "retracted") continue;
    let rel = relevance(`${c.subject} ${c.predicate} ${c.value}`, c.embedding);
    if (imClaimVolltext.has(c.id) && rel > 0) rel = Math.max(rel, 0.25);
    if (rel < 0.18) continue;
    hits.push({
      kind: "claim",
      id: c.id,
      observedAt: c.observedAt,
      text: `[Wissen] ${formatClaim(c)}`,
      score:
        rel *
        (0.5 + c.confidence / 2) *
        claimSourceFactor(c) *
        Math.max(0.3, recency(c.observedAt)),
    });
  }

  for (const e of episodes) {
    const text = `${e.kind}: ${e.summary}`;
    const rel = relevance(text, null);
    if (rel < 0.18 || !e.summary) continue;
    hits.push({
      kind: "episode",
      id: e.id,
      text: `[Episode ${e.startedAt.toISOString().slice(0, 10)}] ${text}`,
      score: rel * 0.7 * Math.max(0.2, recency(e.startedAt)),
    });
  }

  // The dashboard archives the same utterance in two tables. Only suppress a
  // mirror if its canonical, authorized counterpart actually qualified here.
  // Never identify a separate channel, a different speaker or an edit by text alone.
  const dashboardCopies = new Set<string>();
  for (const m of archive) {
    if (isCurrentInput(m.id)) continue;
    const rel = lexicalRelevance(q, m.content);
    if (rel < 0.18) continue;
    const speaker = m.role === "assistant" ? "Lukas" : betreiberName();
    if (m.role === "assistant" || m.role === "user") {
      const copy = speaker + ": " + m.content.trim();
      if (copy.length <= 4000 && consistent(m.content)) dashboardCopies.add(m.role + "\n" + copy);
    }
    hits.push({
      kind: "conversation",
      id: m.id,
      text: `[Original-Chat ${m.createdAt.toISOString()}|${speaker}] ${m.content}`,
      // Originalquellen bekommen einen hohen Quellenfaktor; Alter senkt sie
      // nur wenig, weil ein alter exakter Satz fuer Erinnerungsfragen wichtig ist.
      score: rel * 0.95 * Math.max(0.55, recency(m.createdAt)),
    });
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
      const key = body.normalize("NFC").toLowerCase();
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
  return prioritizeReferences(q, ranked).slice(0, limit);
}

export async function memoryContextFor(query: string, limit = 6): Promise<string> {
  const hits = await searchMemory(query, limit);
  return projektGedachtnis(query, hits);
}

/*
 * Dasselbe, aber ohne das, was ohnehin schon im Prompt steht.
 *
 * DAS PROBLEM, gegen das das steht: der System-Prompt traegt bereits die zehn
 * wichtigsten und die zehn neuesten Erinnerungen. Die Suche daneben lieferte
 * dieselben Zeilen ein zweites Mal — in einem anderen Format, weshalb es beim
 * Lesen nicht auffiel. Bezahlt wurde es zweimal, und schlimmer: eine doppelt
 * genannte Erinnerung wirkt auf ein Modell wichtiger als eine einmal genannte.
 * Die Wiederholung hat also nicht nur Geld gekostet, sie hat auch das Gewicht
 * verschoben.
 *
 * NACHGEFASST STATT NUR GESTRICHEN: waeren die Doppelten einfach entfernt
 * worden, blieben von acht Plaetzen vielleicht fuenf uebrig — die Suche haette
 * sich also selbst bestraft. Deshalb wird breiter geholt und danach auf die
 * gewuenschte Zahl aufgefuellt.
 */
/**
 * Die Auswahl selbst — ohne Datenbank, damit sie pruefbar ist.
 *
 * NUR `kind === "memory"` wird verglichen, und das ist keine Feinheit: IDs
 * sind pro Tabelle vergeben. Die Episode 3 ist nicht die Erinnerung 3. Wer
 * bloss die Zahl vergleicht, wirft richtige Treffer weg und merkt es nie —
 * es fehlt ja nur etwas, es steht nichts Falsches da.
 */
export function waehleOhneDoppel(
  hits: MemoryHit[],
  limit: number,
  ausser: Set<number>,
): MemoryHit[] {
  return hits.filter((h) => !(h.kind === "memory" && ausser.has(h.id))).slice(0, limit);
}

export async function memoryContextOhne(
  query: string,
  limit: number,
  ausser: Set<number>,
): Promise<string> {
  if (ausser.size === 0) return memoryContextFor(query, limit);

  /*
   * BREITER HOLEN, dann auswaehlen. Wer nur streicht, laesst von acht
   * Treffern vielleicht fuenf uebrig — dann bestraft sich die Suche fuer
   * jede Erinnerung, die ohnehin schon wichtig genug war, um oben zu stehen.
   */
  const hits = await searchMemory(query, limit + ausser.size);
  const available = waehleOhneDoppel(hits, hits.length, ausser);
  const uebrig = prioritizeReferences(query, available).slice(0, limit);
  return projektGedachtnis(query, uebrig);
}
