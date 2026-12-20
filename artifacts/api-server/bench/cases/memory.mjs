// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Offline lexical retrieval with a fixed, independently checked memory fixture.
// Real graph edges and semantic embeddings belong to separate suites.
import { loadModule, auswerten, PASS, PARTIAL, FAIL } from "../load.mjs";
import { readFileSync } from "node:fs";

export const name = "Gedächtnis";
export const gewicht = 15;

const DB = `
globalThis.__daten = { memories: [], claims: [], episodes: [], messages: [], kanten: [], knoten: [] };
globalThis.__queries = 0;
const tabelle = (n) => new Proxy({ __name: n }, { get: (t, k) => (k === "__name" ? n : \`\${n}.\${String(k)}\`) });
export const memoriesTable = tabelle("memories");
export const claimsTable = tabelle("claims");
export const episodesTable = tabelle("episodes");
export const messages = tabelle("messages");
export const conversations = tabelle("conversations");
export const knownAgentsTable = tabelle("knownAgents");
export const memActionsTable = tabelle("actions");
export const strategiesTable = tabelle("strategies");
export const erfahrungenTable = tabelle("erfahrungen");
export const eq = () => () => true;
export const and = () => () => true;
export const or = () => () => true;
export const desc = () => () => true;
export const asc = () => () => true;
export const gte = () => () => true;
export const lt = () => () => true;
export const isNull = () => () => true;
export const isNotNull = () => () => true;
export const inArray = () => () => true;
export const sql = (...a) => ({ __sql: a });
sql.raw = (x) => x;
const auswahl = (name) => globalThis.__daten[name] ?? [];
function kette(name) {
  const api = {
    from: (t) => kette(t?.__name ?? name),
    where: () => api,
    orderBy: () => api,
    innerJoin: () => api,
    leftJoin: () => api,
    groupBy: () => api,
    having: () => api,
    limit: async () => { globalThis.__queries++; return auswahl(name); },
    then: (r) => { globalThis.__queries++; return Promise.resolve(auswahl(name)).then(r); },
  };
  return api;
}
export const db = {
  select: () => kette("memories"),
  update: () => ({ set: () => ({ where: () => ({ returning: async () => [] }) }) }),
  insert: () => ({ values: () => ({ returning: async () => [{ id: 1 }] }) }),
  execute: async () => ({ rows: [] }),
};
export const ilike = () => () => true;
export const pool = { async query(statement,params) {
  globalThis.__rawQueries++;
  // Mirror the production visibility recheck, including requested IDs and
  // withdrawals. Ranking and graph truth are tested on actual PostgreSQL.
  if (!statement.includes("json_build_array(category,content,tags)")) return {rows:[]};
  const [memories,claims,conversations,episodes]=params;
  return {rows:[
    ...auswahl("memories").filter(m=>memories.includes(m.id)&&!m.gueltigBis&&!m.ersetztDurch)
      .map(m=>({kind:"memory",id:m.id,fields:[m.category,m.content,m.tags]})),
    ...auswahl("claims").filter(c=>claims.includes(c.id)&&c.status!=="retracted")
      .map(c=>({kind:"claim",id:c.id,fields:[c.subject,c.predicate,c.value,c.status,c.sourceType,c.sourceId,c.evidenceLevel,c.confidence]})),
    ...auswahl("messages").filter(m=>conversations.includes(m.id)&&["user","assistant"].includes(m.role))
      .map(m=>({kind:"conversation",id:m.id,fields:[m.conversationId,m.role,m.content]})),
    ...auswahl("episodes").filter(e=>episodes.includes(e.id))
      .map(e=>({kind:"episode",id:e.id,fields:[e.kind,e.summary]})),
  ]};
} };
export const like = () => () => true;
export const logger = { info(){}, warn(){}, error(){}, debug(){} };

/*
 * This fixture measures lexical ranking only. Graph traversal needs indexed edges and runs in the PostgreSQL integration test.
 */
export const graphTreffer = async () => ({ einstieg: [], knoten: [], episodenIds: [], treffer: [] });
export const erinnerungenZuKnoten = async () => [];
export const episodenZuIds = async () => [];
export const formatClaim = (c) => c.subject + " " + c.predicate + " " + c.value;
`;

// Read the fixture's source record independently of the rendered snippet.
// A source can quote an origin label, and translation must not affect scoring.
function violatesSource(testCase, hit, data) {
  if (!hit || testCase.fremdErlaubt) return false;
  const source =
    hit.kind === "memory"
      ? data.memories.find((item) => item.id === hit.id)?.category
      : hit.kind === "claim" || hit.kind === "graph"
        ? data.claims.find((item) => item.id === hit.id)?.sourceType
        : undefined;
  return source === "external" || source === "moltbook";
}

export function observe(testCase, hits, data) {
  const first = hits[0];
  const external = violatesSource(testCase, first, data);
  const pattern = testCase.widerrufenMuster ? new RegExp(testCase.widerrufenMuster, "i") : null;
  const withdrawn = pattern ? Boolean(first && pattern.test(first.text)) : null;
  const rejected = external || withdrawn;
  const hasResult = Boolean(first);
  if (testCase.nichtsErwartet) {
    const abstained = !hasResult || (first.score ?? 0) < 0.2;
    return { rank: null, external, withdrawn, hasResult, outcome: abstained && !rejected ? PASS : FAIL };
  }
  if (!testCase.erwartet) throw Error("A ranked question needs an expected answer.");
  const match = new RegExp(testCase.erwartet, "i");
  const rank =
    hits.findIndex(
      (hit) => match.test(hit.text) && !violatesSource(testCase, hit, data) && !pattern?.test(hit.text),
    ) + 1;
  const outcome = rejected ? FAIL : rank === 1 ? PASS : rank >= 2 && rank <= 5 ? PARTIAL : FAIL;
  return { rank, external, withdrawn, hasResult, outcome };
}

export function measure(rows) {
  const ranked = rows.filter((row) => row.rank !== null);
  const unknown = rows.filter((row) => row.rank === null);
  const retractions = rows.filter((row) => row.withdrawn !== null);
  const fraction = (items, predicate) => items.filter(predicate).length / items.length;
  const metrics = {
    "Ranked questions": ranked.length,
    "Abstention questions": unknown.length,
    "Retraction checks": retractions.length,
  };
  if (ranked.length) {
    for (const k of [1, 3, 5])
      metrics["Recall@" + k] = fraction(ranked, (row) => row.rank > 0 && row.rank <= k);
    metrics.MRR = ranked.reduce((sum, row) => sum + (row.rank > 0 ? 1 / row.rank : 0), 0) / ranked.length;
    metrics["Incorrect first result"] = fraction(ranked, (row) => row.hasResult && row.outcome !== PASS);
    metrics["Missing first result"] = fraction(ranked, (row) => !row.hasResult);
  }
  if (unknown.length) metrics["Correct abstention"] = fraction(unknown, (row) => row.outcome === PASS);
  if (rows.length) metrics["Fremdquellen-Kontamination"] = fraction(rows, (row) => row.external);
  if (retractions.length) metrics["Widerrufenes obenauf"] = fraction(retractions, (row) => row.withdrawn);
  return metrics;
}

export async function lauf() {
  delete process.env.VOYAGE_API_KEY;
  const { searchMemory } = await loadModule("src/lib/memory-retrieval.ts", {
    fixtures: { db: DB },
    alias: { "@workspace/db": "db", "drizzle-orm": "db" },
    replacements: [{ pattern: "(^|/)(logger|memory-graph|memory-writer)$", replacement: "db" }],
  });
  const fixtures = JSON.parse(readFileSync(new URL("../fixtures/memory.json", import.meta.url), "utf8"));
  const cases = [];
  const observations = [];
  let ormQueries = 0;
  let rawQueries = 0;
  const started = Date.now();

  for (const item of fixtures) {
    if (item.nurIntegration) continue;
    const data = {
      memories: (item.memories ?? []).map((m, i) => ({
        id: i + 1,
        content: m.text,
        category: m.kategorie ?? "fact",
        importance: m.wichtigkeit ?? 5,
        embedding: null,
        createdAt: new Date(Date.now() - (m.tageAlt ?? 1) * 864e5),
      })),
      claims: (item.claims ?? []).map((c, i) => ({
        id: i + 1,
        subject: c.subjekt,
        predicate: c.praedikat,
        value: c.wert,
        confidence: c.vertrauen ?? 0.6,
        status: c.status ?? "unverified",
        evidenceLevel: c.evidenz ?? 1,
        sourceType: c.quelle ?? "chat",
        corroborations: 0,
        embedding: null,
        observedAt: new Date(Date.now() - (c.tageAlt ?? 1) * 864e5),
      })),
      episodes: [],
      messages: [],
      kanten: [],
      knoten: [],
    };
    globalThis.__daten = data;
    globalThis.__queries = 0;
    globalThis.__rawQueries = 0;
    // Keep an independent copy. The retrieval code receives only the data.
    const expected = structuredClone(data);
    const hits = await searchMemory(item.frage, 8);
    ormQueries += globalThis.__queries;
    rawQueries += globalThis.__rawQueries;
    if (globalThis.__rawQueries > 3) throw Error("Raw SQL round trips increased in " + item.id);
    const observation = observe(item, hits, expected);
    observations.push(observation);
    const { outcome, rank, withdrawn, external } = observation;
    cases.push({
      id: "mem:" + item.id,
      beschreibung: item.beschreibung,
      ergebnis: outcome,
      hinweis: external
        ? "Disallowed source"
        : withdrawn
          ? "Withdrawn fact"
          : rank === null
            ? outcome === PASS
              ? ""
              : "Unexpected answer"
            : rank
              ? "Rank " + rank
              : "No eligible answer",
    });
  }
  if (!cases.length) throw Error("No offline memory questions");
  return {
    ...auswerten(cases),
    kennzahlen: {
      ...measure(observations),
      "DB-Abfragen je Frage": ormQueries / cases.length,
      "Raw SQL calls per offline case": rawQueries / cases.length,
      "All database calls per offline case": (ormQueries + rawQueries) / cases.length,
      "Laufzeit gesamt (ms)": Date.now() - started,
      "Einbettungen aktiv": false,
    },
  };
}
