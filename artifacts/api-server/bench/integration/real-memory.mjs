// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Real graph and SQL retrieval, with embeddings disabled. The fixture
// records supply the ground truth independently of the rendered snippet.
import pg from "pg";
import { readFileSync } from "node:fs";
import { observe, measure } from "../cases/memory.mjs";
import { auswerten as summarize } from "../load.mjs";

export const name = "Integration: Gedächtnis (echtes Postgres)";
const fixtures = new URL("../fixtures/memory.json", import.meta.url);

async function examine(client, searchMemory, item) {
  const sources = { memories: [], claims: [] };
  try {
    for (const note of item.memories ?? []) {
      const category = note.kategorie ?? "fact";
      const { rows } = await client.query(
        `INSERT INTO lukas_memories (content, category, importance, created_at)
         VALUES ($1,$2,$3,now() - ($4 || ' days')::interval) RETURNING id`,
        [note.text, category, note.wichtigkeit ?? 5, String(note.tageAlt ?? 1)],
      );
      sources.memories.push({ id: rows[0].id, category });
    }
    for (const claim of item.claims ?? []) {
      const sourceType = claim.quelle ?? "chat";
      const { rows } = await client.query(
        `INSERT INTO lukas_claims (subject, predicate, value, confidence, status, evidence_level, source_type, observed_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,now() - ($8 || ' days')::interval) RETURNING id`,
        [claim.subjekt, claim.praedikat, claim.wert, claim.vertrauen ?? 0.6, claim.status ?? "unverified",
         claim.evidenz ?? 1, sourceType, String(claim.tageAlt ?? 1)],
      );
      sources.claims.push({ id: rows[0].id, sourceType });
    }
    const hits = await searchMemory(item.frage, 8);
    for (const hit of hits) {
      const owned = hit.kind === "memory" ? sources.memories :
        hit.kind === "claim" || hit.kind === "graph" ? sources.claims : [];
      if (!owned.some(source => source.id === hit.id))
        throw Error("Integration search returned a source outside its own fixture.");
    }
    return observe(item, hits, sources);
  } finally {
    // Delete only rows whose INSERT succeeded in this case. Do not cascade,
    // reset sequences or clear an unrelated participant's records.
    if (sources.memories.length)
      await client.query("DELETE FROM lukas_memories WHERE id = ANY($1)", [sources.memories.map(x => x.id)]);
    if (sources.claims.length)
      await client.query("DELETE FROM lukas_claims WHERE id = ANY($1)", [sources.claims.map(x => x.id)]);
  }
}

async function requireEmpty(client) {
  const { rows } = await client.query(`SELECT
    EXISTS (SELECT FROM lukas_memories) OR EXISTS (SELECT FROM lukas_claims)
    OR EXISTS (SELECT FROM lukas_episodes) AS occupied`);
  if (rows[0].occupied) throw Error("Refusing nonempty memory tables. Use an empty disposable test database.");
}

export async function lauf() {
  const connectionString = process.env.BENCH_DATABASE_URL;
  if (!connectionString) return { uebersprungen: true, grund: "BENCH_DATABASE_URL is missing" };
  const data = JSON.parse(readFileSync(fixtures, "utf8"));
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 10000 });
  const settings = ["DATABASE_URL", "VOYAGE_API_KEY", "LUKAS_PROJECTS", "LUKAS_PROJEKTE"];
  const previous = settings.map(key => process.env[key]);
  let bundle;
  let locked = false;
  try {
    await client.connect();
    const { rows } = await client.query("SELECT pg_try_advisory_lock(750043090,39051725) AS acquired");
    if (rows[0].acquired !== true) throw Error("Another memory suite is already running on this test database");
    locked = true;
    await requireEmpty(client);
    for (const key of settings) delete process.env[key];
    process.env.DATABASE_URL = connectionString;
    bundle = await import(new URL("../../dist/memory-bench.mjs", import.meta.url).href);
    const cases = [];
    const observations = [];
    const started = Date.now();
    for (const item of data) {
      const result = await examine(client, bundle.searchMemory, item);
      observations.push(result);
      const { outcome, rank, withdrawn, external } = result;
      cases.push({
        id: "memecht:" + item.id,
        beschreibung: item.beschreibung,
        ergebnis: outcome,
        hinweis: external ? "Disallowed source" : withdrawn ? "Withdrawn fact" :
          rank === null ? outcome === "PASS" ? "" : "Unexpected answer" : rank ? "Rank " + rank : "No eligible answer",
      });
    }
    await requireEmpty(client);
    return {
      ...summarize(cases),
      kennzahlen: {
        ...measure(observations),
        "Laufzeit gesamt (ms)": Date.now() - started,
        "Graph aktiv": true,
        "Einbettungen aktiv": false,
      },
    };
  } finally {
    try {
      await bundle?.pool.end();
    } finally {
      settings.forEach((key, index) => {
        if (previous[index] === undefined) delete process.env[key];
        else process.env[key] = previous[index];
      });
      try {
        if (locked) await client.query("SELECT pg_advisory_unlock(750043090,39051725)");
      } finally {
        await client.end();
      }
    }
  }
}
