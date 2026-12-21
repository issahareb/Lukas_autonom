// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";

const filename = fileURLToPath(import.meta.url);
const mode = process.argv[2];
if (!mode) {
  await withPostgres(async (db, url) => {
    const failures = [];
    const run = (name) => {
      const result = runInFixture(url, ["--import", "tsx", filename, name]);
      return JSON.parse(
        result
          .split("\n")
          .find((line) => line.startsWith("RESULT "))
          .slice(7),
      );
    };
    const check = (name, action) => {
      try {
        action();
        console.log("PASS", name);
      } catch (error) {
        failures.push(name + ": " + error.message.slice(0, 100));
      }
    };
    const seed = async (count) =>
      db.query(
        `INSERT INTO lukas_meldungen (betreff,text,dringend)
       SELECT 'SMS #'||g, 'Open the dashboard to review this SMS.',true FROM generate_series(1,$1) AS g`,
        [count],
      );
    await seed(12);
    await db.query(`INSERT INTO lukas_meldungen (betreff,text,dringend,status,created_at)
      VALUES ('expired','too old',true,'offen',now()-interval '25 hours'),
             ('closed','already closed',true,'erledigt',now()),
             ('routine','regular update',false,'offen',now())`);
    check("no address does not consume any notifications", () => assert.equal(run("off").attempts, 0));
    const burst = run("burst");
    check("parallel pollers share a single ten-item batch", () => {
      assert.equal(burst.attempts, 1);
      assert.equal(burst.mentioned, 10);
      assert.equal(burst.total, 10);
    });
    check("operator language applies to alert subjects and bodies", () => assert.equal(burst.english, true));
    check("the configured address is fixed and only eligible messages are included", () => {
      assert.ok(burst.destinations);
      assert.ok(burst.filtered);
    });
    const restart = run("restart");
    check("restarting a worker cannot release the half-hour cooldown", () =>
      assert.equal(restart.attempts, 0),
    );
    const state = await db.query(`SELECT COUNT(*) FILTER(WHERE alarmiert_at IS NOT NULL)::int AS n,
      COUNT(*) FILTER(WHERE status='offen')::int AS pending FROM lukas_meldungen`);
    check("ten email claims leave every inbox status unchanged", () =>
      assert.deepEqual(state.rows[0], { n: 10, pending: 14 }),
    );
    await db.query(
      "UPDATE lukas_meldungen SET alarmiert_at=now()-interval '31 minutes' WHERE alarmiert_at IS NOT NULL",
    );
    const more = run("next");
    check("the remaining two alerts are available after the cooldown", () => {
      assert.equal(more.attempts, 1);
      assert.equal(more.total, 2);
    });
    await db.query("DELETE FROM lukas_meldungen");
    await seed(1);
    const stale = run("close");
    check("a concurrent acknowledgement before the claim prevents stale mail", () =>
      assert.equal(stale.attempts, 0),
    );
    await db.query("DELETE FROM lukas_meldungen");
    await seed(1);
    const unknown = run("lost");
    await seed(1);
    const afterFailure = run("recovery");
    check("a lost send acknowledgement holds both replay and the next batch", () => {
      assert.equal(unknown.attempts, 1);
      assert.equal(unknown.unknown, true);
      assert.equal(afterFailure.attempts, 0);
    });
    await db.query("DELETE FROM lukas_meldungen");
    await seed(1);
    await db.query(`CREATE FUNCTION stop_batch() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RETURN NULL; END $$;
      CREATE TRIGGER lost_claim BEFORE UPDATE OF alarmiert_at ON lukas_meldungen FOR EACH ROW EXECUTE FUNCTION stop_batch()`);
    const aborted = run("aborted");
    check("an unrecorded claim cannot submit mail", () => assert.equal(aborted.attempts, 0));
    await db.query(`CREATE OR REPLACE FUNCTION stop_batch() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN NEW.alarmiert_at=NULL; RETURN NEW; END $$`);
    check("a returned row without a claim timestamp cannot authorize mail", () =>
      assert.equal(run("missing-stamp").attempts, 0),
    );
    await db.query("DROP TRIGGER lost_claim ON lukas_meldungen");
    check("a fresh process can claim a batch that was never sent", () =>
      assert.equal(run("fresh").attempts, 1),
    );
    assert.deepEqual(failures, [], "Notification email regressions");
  });
} else {
  const url = privateUrl(process.env.DATABASE_URL);
  isolate();
  Object.assign(process.env, {
    DATABASE_URL: url.href,
    NODE_ENV: "production",
    LUKAS_BACKGROUND_PAUSED: "true",
    LUKAS_DAILY_REPORT_LANGUAGE: "en",
  });
  const address = "operator@example.invalid";
  if (mode !== "off") process.env.LUKAS_ALARM_EMAIL = address;
  const { pool } = await import("@workspace/db");
  const { pruefeAlarme: poll } = await import("../../src/lib/alarm.ts");
  const sent = [];
  const send = async (to, subject, body) => {
    sent.push({ to, subject, body });
    if (mode === "lost") throw Error("synthetic transport outage");
  };
  let total = 0,
    unknown = false;
  try {
    if (mode === "burst" || mode === "close") {
      const peers = mode === "burst" ? 4 : 1;
      const gate = await pool.connect();
      let jobs;
      try {
        await gate.query("BEGIN");
        await gate.query("LOCK TABLE lukas_meldungen IN SHARE MODE");
        jobs = Promise.all(Array.from({ length: peers }, () => poll(send)));
        const until = Date.now() + 10_000;
        for (;;) {
          const { rows } = await gate.query(`SELECT count(DISTINCT pid)::int n FROM pg_locks
            WHERE database=(SELECT oid FROM pg_database WHERE datname=current_database())
              AND NOT granted AND pid<>pg_backend_pid()`);
          if (rows[0].n >= peers) break;
          if (Date.now() > until) throw Error("Concurrent workers did not reach the write barrier");
          await delay(10);
        }
        if (mode === "close") await gate.query("UPDATE lukas_meldungen SET status='erledigt' WHERE dringend");
      } finally {
        await gate.query("COMMIT");
        gate.release();
      }
      total = (await jobs).reduce((a, b) => a + b, 0);
    } else {
      try {
        total = await poll(send);
      } catch (error) {
        if (error.message !== "synthetic transport outage") throw error;
        unknown = true;
      }
    }
    console.log(
      "RESULT",
      JSON.stringify({
        attempts: sent.length,
        total,
        unknown,
        mentioned: sent.reduce((n, item) => n + (item.body.match(/SMS #/g) ?? []).length, 0),
        destinations: sent.every((item) => item.to === address),
        filtered: sent.every((item) => !/expired|routine|closed/.test(item.body)),
        english: sent.every(
          (item) =>
            item.subject === "Lukas · 10 urgent notifications" &&
            item.body.includes("10 urgent notifications"),
        ),
      }),
    );
  } finally {
    await pool.end();
  }
}
