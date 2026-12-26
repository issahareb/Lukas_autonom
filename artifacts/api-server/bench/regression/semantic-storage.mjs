// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";

if (process.argv[2] !== "worker") {
  const vector = process.argv[2] === "--vector";
  await withPostgres(async (db, url) => {
    if (vector) {
      // Only in the newly created disposable database.
      await db.query("CREATE EXTENSION vector WITH SCHEMA public");
      await db.query(readFileSync(new URL("../../../../docs/engineering/optional-memory-vector.sql", import.meta.url), "utf8"));
    }
    const report = runInFixture(url, ["--import", "tsx", fileURLToPath(import.meta.url),
      "worker", vector ? "native" : "portable"], {timeout: 120000});
    assert.match(report, /PASS semantic storage/);
    console.log(report.trim());
  });
} else {
  const url = privateUrl(process.env.DATABASE_URL);
  isolate();
  process.env.DATABASE_URL = url.href;
  const native = process.argv[3] === "native";
  const { pool } = await import("@workspace/db");
  const { semanticCandidates } = await import("../../src/lib/semantic-candidates.ts");
  try {
    const width = native ? 1024 : 2;
    const count = native ? 10000 : 1000;
    const query = Array(width).fill(0);
    query[0] = 1;
    const noise = Array.from(query, (_,i) => i ? Math.cos(i)/width : 0);
    const insert = "INSERT INTO lukas_memories(content,category,importance,embedding) ";
    const first = await pool.query(insert + "VALUES ('Early','fact',8,$1::jsonb) RETURNING id", [JSON.stringify(query)]);
    const id = first.rows[0].id;
    await pool.query(insert + "SELECT 'Later '||i,'fact',5,$1::jsonb FROM generate_series(1,$2::integer) i",
      [JSON.stringify(noise), count]);
    await pool.query(insert + `VALUES ('Null','fact',5,'null'),('Empty','fact',5,'[]'),
      ('Bad','fact',5,'["1",0]'),('Dimensions','fact',5,'[1,0,0]'),('Zero','fact',5,'[0,0]')`);
    const prior = (await pool.query("SHOW statement_timeout")).rows[0].statement_timeout;
    const started = performance.now();
    assert.deepEqual(await semanticCandidates(query), [id]);
    const elapsed = Math.round(performance.now()-started);
    assert.equal((await pool.query("SHOW statement_timeout")).rows[0].statement_timeout, prior);
    await pool.query("UPDATE lukas_memories SET embedding = $1::jsonb WHERE id = $2", [JSON.stringify(noise),id]);
    assert.deepEqual(await semanticCandidates(query), []);
    await pool.query("UPDATE lukas_memories SET gueltig_bis=now(), embedding=$1::jsonb WHERE id=$2", [JSON.stringify(query),id]);
    assert.deepEqual(await semanticCandidates(query), []);
    console.log("PASS semantic storage", {native, width, count, elapsedMs: elapsed});
  } finally { await pool.end(); }
}
