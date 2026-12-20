// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { withPostgres, runInFixture } from "./postgres.mjs";
import { lauf as evaluate } from "../integration/real-memory.mjs";

// Exercise the same entry point as the integration command. Every child has
// a verified disposable database and must exit without any forced process exit.
const phase = process.argv[2];
if (!phase) {
  await withPostgres(async (db, url) => {
    const run = name => runInFixture(url, [fileURLToPath(import.meta.url), name], {
      flags: { BENCH_DATABASE_URL: url, LOG_LEVEL: "silent" },
      timeout: 15000,
    });
    const check = async expected => {
      const result = await db.query("SELECT content FROM lukas_memories ORDER BY id");
      assert.deepEqual(result.rows.map(row => row.content), expected);
      assert.equal((await db.query("SELECT 1 FROM lukas_claims LIMIT 1")).rowCount, 0);
    };
    await db.query("SELECT pg_advisory_lock(750043090,39051725)");
    try {
      run("overlap");
    } finally {
      await db.query("SELECT pg_advisory_unlock(750043090,39051725)");
    }
    await check([]);
    run("interruption");
    await check([]);
    run("complete");
    await check([]);
    await db.query("INSERT INTO lukas_memories (category, content, importance) VALUES ('fact', 'preserve me', 5)");
    run("occupied");
    await check(["preserve me"]);
  });
  console.log("PASS retrieval lifecycle, interrupted insert, concurrent owner and existing fixture protection");
} else {
  assert.equal(process.env.BENCH_DATABASE_URL, process.env.DATABASE_URL);
  const target = new URL(process.env.BENCH_DATABASE_URL);
  assert.match(target.pathname, /^\/offline_[a-f0-9]{32}$/);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(target.hostname));
  if (phase === "interruption") {
    const query = pg.Client.prototype.query;
    let count = 0;
    pg.Client.prototype.query = function (statement, ...args) {
      if (String(statement).includes("INSERT INTO lukas_memories") && ++count === 2)
        throw Error("Injected fixture interruption");
      return query.call(this, statement, ...args);
    };
    await assert.rejects(evaluate(), /Injected fixture interruption/);
  } else if (phase === "complete") {
    const result = await evaluate();
    assert.equal(result.gesamt, 18);
    assert.equal(result.kennzahlen["Ranked questions"] + result.kennzahlen["Abstention questions"], 18);
  } else if (phase === "occupied") {
    await assert.rejects(evaluate(), /nonempty/);
  } else {
    assert.equal(phase, "overlap");
    await assert.rejects(evaluate(), /already running/);
  }
  assert.equal(process.env.DATABASE_URL, target.href);
}
