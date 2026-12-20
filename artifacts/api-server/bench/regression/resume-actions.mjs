// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
const phase = process.argv[2];
if (!phase) {
  await withPostgres(async (db, url) => {
    const run = (mode, kill = false) =>
      runInFixture(
        url,
        ["--import", "tsx", fileURLToPath(import.meta.url), mode],
        { signal: kill ? "SIGKILL" : null },
      );
    await db.query("CREATE TABLE fixture_writes(key text)");
    await db.query(
      "INSERT INTO lukas_conversations(id,title) VALUES(1,'resume')",
    );
    run("crash", true);
    assert.equal((await db.query("SELECT * FROM fixture_writes")).rowCount, 1);
    run("recover");
    const rows = (
      await db.query("SELECT key FROM fixture_writes ORDER BY key")
    ).rows.map((r) => r.key);
    assert.deepEqual(
      rows,
      ["one", "two"],
      "Only the missing effect can run after a crash before the checkpoint",
    );
    run("new");
    assert.equal(
      (await db.query("SELECT * FROM fixture_writes WHERE key='one'")).rowCount,
      2,
      "A separate job can deliberately repeat a command",
    );
    run("plan-crash", true);
    run("plan-recover");
    assert.equal(
      (await db.query("SELECT * FROM fixture_writes WHERE key='one'")).rowCount,
      3,
      "An autonomous plan resumes only the missing step",
    );
    run("crash", true);
    run("recover-reused-id");
    assert.equal(
      (await db.query("SELECT * FROM fixture_writes WHERE key='one'")).rowCount,
      4,
      "Repeating a tool ID across sessions cannot replay its action",
    );
    run("crash", true);
    await db.query(
      "UPDATE lukas_aktionen SET unterhaltung=NULL WHERE id=(SELECT max(id) FROM lukas_aktionen)",
    );
    run("recover-mismatch");
    assert.equal(
      (await db.query("SELECT * FROM fixture_writes WHERE key='one'")).rowCount,
      5,
      "A mismatched journal is held, not promoted or discarded",
    );
    run("recover-later");
    assert.equal(
      (await db.query("SELECT * FROM fixture_writes WHERE key='one'")).rowCount,
      5,
      "Another continuation cannot erase an outstanding hold",
    );
    console.log(
      "PASS kill after durable acknowledgement, one missing step resumes and a new job remains possible",
    );
  });
} else {
  privateUrl(process.env.DATABASE_URL);
  const { pool } = await import("@workspace/db");
  const work = await import("../../src/lib/work-progress.ts");
  const { mitAktionsbuch: dispatch } =
    await import("../../src/lib/action-ledger.ts");
  const keys = phase === "new" ? ["one"] : ["one", "two"];
  try {
    const scope = phase.startsWith("plan-") ? "autonomie:14" : "conversation:1";
    await work.withWorkProgress(
      scope,
      phase.startsWith("recover") ? "weiter" : "Process records one and two",
      async () => {
        const calls = keys.map((key) => ({
          id: (phase === "recover-reused-id" ? "crash" : phase) + "-" + key,
          name: "execute_on_host",
          arguments: JSON.stringify({ command: key }),
        }));
        await work.planWorkBatch(calls);
        for (const call of calls) {
          const input = JSON.parse(call.arguments);
          const binding = await work.startWorkStep(call);
          const result = await dispatch(
            call.name,
            input,
            1,
            async () => {
              await pool.query("INSERT INTO fixture_writes VALUES ($1)", [
                input.command,
              ]);
              return "verified";
            },
            undefined,
            undefined,
            binding,
          );
          if (phase.endsWith("crash")) process.kill(process.pid, "SIGKILL");
          if (phase === "recover-mismatch" && input.command === "one")
            assert.equal(JSON.parse(result).status, "uncertain");
          await work.finishWorkStep(call, result);
        }
      },
    );
  } finally {
    await pool.end();
  }
}
