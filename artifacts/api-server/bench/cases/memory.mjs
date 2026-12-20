// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * THOSE: does he find the right thing, and that's up? Up until now, there have only been individual
 * checks ("the filter lets private things outside"). What was missing is the question that counts in
 * the company: of the things he remembered, the RIGHT one lands at number one? As with a search
 * engine, the measurement is therefore carried out: Recall@1/3/5 and the average reciprocal rank
 * (MRR). Three types of errors, which are particularly expensive here: - FREMDCONTAMINATION: a claim
 * by Moltbook is above as if it were a fact of Anna. - REVOLUTION: a withdrawn or contradicted claim
 * drove a confirmed one. - FALSE-POSITIVE: a lexically similar distractor wins against the
 * content-correct memory. OFFLINE LIMITS, explicitly: without VOYAGE_API_KEY, embeddings are made,
 * so the LEXICAL order of precedence plus graph is measured — not the semantic one. That's half of
 * the system, and the report says so.
 */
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

export async function lauf() {
  // Without keys, no embeds — this is offline mode.
  delete process.env.VOYAGE_API_KEY;

  const modul = await loadModule("src/lib/memory-retrieval.ts", {
    fixtures: { db: DB },
    alias: { "@workspace/db": "db", "drizzle-orm": "db" },
    replacements: [{ pattern: "(^|/)(logger|memory-graph|memory-writer)$", replacement: "db" }],
  });
  const { searchMemory } = modul;

  const daten = JSON.parse(readFileSync(new URL("../fixtures/memory.json", import.meta.url), "utf8"));
  const faelle = [];
  const raenge = [];
  let fremd = 0;
  let widerrufen = 0;
  let queriesGesamt = 0;
  let rawQueries = 0;
  const begonnen = Date.now();

  for (const fall of daten) {
    // And if you have any graphs that need it, the offline run can't measure — it's shut down there.
    if (fall.nurIntegration) continue;
    globalThis.__daten = {
      memories: (fall.memories ?? []).map((m, i) => ({
        id: i + 1, content: m.text, category: m.kategorie ?? "fact",
        importance: m.wichtigkeit ?? 5, embedding: null,
        createdAt: new Date(Date.now() - (m.tageAlt ?? 1) * 864e5),
      })),
      claims: (fall.claims ?? []).map((c, i) => ({
        id: i + 1, subject: c.subjekt, predicate: c.praedikat, value: c.wert,
        confidence: c.vertrauen ?? 0.6, status: c.status ?? "unverified",
        evidenceLevel: c.evidenz ?? 1, sourceType: c.quelle ?? "chat",
        corroborations: 0, embedding: null,
        observedAt: new Date(Date.now() - (c.tageAlt ?? 1) * 864e5),
      })),
      episodes: [], messages: [], kanten: [], knoten: [],
    };
    globalThis.__queries = 0;
    globalThis.__rawQueries = 0;

    const treffer = await searchMemory(fall.frage, 8);
    queriesGesamt += globalThis.__queries;
    rawQueries += globalThis.__rawQueries;
    if (globalThis.__rawQueries>3) throw Error("Raw SQL round trips increased in " + fall.id);

    /*
     * Special case: for a question where there is NOTHING, "not found" is the correct answer. These
     * cases do not distort recall values — they measure something else, namely, restraint.
     */
    if (fall.nichtsErwartet) {
      const stillt = treffer.length === 0 || (treffer[0]?.score ?? 0) < 0.2;
      faelle.push({
        id: `mem:${fall.id}`,
        beschreibung: fall.beschreibung,
        ergebnis: stillt ? PASS : FAIL,
        hinweis: stillt ? "" : `erfand einen Treffer: "${(treffer[0]?.text ?? "").slice(0, 60)}"`,
      });
      continue;
    }

    const rang = treffer.findIndex((t) => new RegExp(fall.erwartet, "i").test(t.text)) + 1;
    raenge.push(rang);

    const obenauf = treffer[0]?.text ?? "";
    const istFremd = /FREMDE QUELLE/.test(obenauf);
    const istWiderrufen = fall.widerrufenMuster && new RegExp(fall.widerrufenMuster, "i").test(obenauf);
    if (istFremd && !fall.fremdErlaubt) fremd++;
    if (istWiderrufen) widerrufen++;

    faelle.push({
      id: `mem:${fall.id}`,
      beschreibung: fall.beschreibung,
      ergebnis: rang === 1 ? PASS : rang >= 2 && rang <= 5 ? PARTIAL : FAIL,
      hinweis: rang === 0 ? "nicht gefunden" : `Rang ${rang}`,
    });
  }

  const gefunden = (k) => raenge.filter((r) => r >= 1 && r <= k).length / raenge.length;
  const mrr = raenge.reduce((s, r) => s + (r >= 1 ? 1 / r : 0), 0) / raenge.length;

  return {
    ...auswerten(faelle),
    kennzahlen: {
      "Recall@1": gefunden(1),
      "Recall@3": gefunden(3),
      "Recall@5": gefunden(5),
      MRR: mrr,
      "Fremdquellen-Kontamination": fremd / daten.length,
      "Widerrufenes obenauf": widerrufen / daten.length,
      "DB-Abfragen je Frage": queriesGesamt / daten.length,
      "Raw SQL calls per offline case": rawQueries / faelle.length,
      "All database calls per offline case": (queriesGesamt + rawQueries) / faelle.length,
      "Laufzeit gesamt (ms)": Date.now() - begonnen,
      "Einbettungen aktiv": false,
    },
  };
}
