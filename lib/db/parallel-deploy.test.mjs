// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Four real startup processes and an isolated PostgreSQL cluster. An intentional
// DDL wait makes the old read/latest/apply race reproducible without timing guesses.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { withTestDatabase } from "./disposable.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const manifest = readMigrationFiles({
  migrationsFolder: fileURLToPath(new URL("migrations/", import.meta.url)),
});
const expected = manifest.map((item) => ({ hash: item.hash, created_at: String(item.folderMillis) }));
const prior = manifest.findIndex((item) => item.sql.some((sql) => sql.includes('"signed_receipt"')));
assert.ok(prior > 0);

function launch(url) {
  const child = spawn(process.execPath, ["lib/db/deploy.mjs"], {
    cwd: root,
    timeout: 60000,
    stdio: "ignore",
    env: {
      PATH: process.env.PATH,
      TMPDIR: process.env.TMPDIR,
      HOME: process.env.HOME,
      CI: "true",
      DATABASE_URL: url,
      npm_config_update_notifier: "false",
      npm_config_offline: "true",
      npm_config_cache: process.env.npm_config_cache,
    },
  });
  return { child, done: once(child, "close") };
}

async function check(client) {
  const history = await client.query("SELECT hash,created_at FROM drizzle.__drizzle_migrations ORDER BY id");
  assert.equal(history.rowCount, expected.length, "An upgrade was missed or applied more than once");
  assert.deepEqual(history.rows, expected);
  assert.equal(
    (await client.query("SELECT signed_receipt FROM lukas_action_attempts LIMIT 0")).fields[0].name,
    "signed_receipt",
  );
  assert.equal((await client.query("SELECT data FROM other_app")).rows[0].data, "unchanged");
}

async function setup(url, work) {
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    await db.query("CREATE TABLE other_app(data text); INSERT INTO other_app VALUES('unchanged')");
    await work(db);
  } finally {
    await db.end();
  }
}

async function prepare(db, stopBefore = prior) {
  // Apply the original statements only through the specified historical release.
  await db.query(
    "CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations(id serial primary key, hash text not null, created_at bigint)",
  );
  for (const entry of manifest.slice(0, stopBefore)) {
    for (const sql of entry.sql) await db.query(sql);
    await db.query("INSERT INTO drizzle.__drizzle_migrations(hash,created_at) VALUES($1,$2)", [
      entry.hash,
      entry.folderMillis,
    ]);
  }
}

await withTestDatabase((url) =>
  setup(url, async (db) => {
    const beforeDelivery = manifest.findIndex((entry) =>
      entry.sql.some((sql) => sql.includes('"delivery_notice_id"')),
    );
    assert.ok(beforeDelivery > prior);
    await prepare(db, beforeDelivery);
    await db.query("INSERT INTO lukas_erfahrungen(werkzeug,kontext,gelungen,grund) VALUES('antwort','nachricht:5',false,'Earlier note')");
    const previousFeedback = (await db.query("SELECT * FROM lukas_erfahrungen ORDER BY id")).rows;
    await db.query(`INSERT INTO lukas_sms(nummer,text,quelle,status,anbieter_id,fingerabdruck,richtung) VALUES
      ('+493023125041','accepted','dashboard','SUCCESS','duplicate','hash-a','raus'),
      ('+493023125041','legacy','lukas','SUCCESS','duplicate','hash-b','raus'),
      ('+493023125042','hold','dashboard','uncertain',null,'hash-c','raus'),
      ('+493023125043','pending','dashboard','offen',null,'hash-d','raus'),
      ('+493023125044','reply','antwort','empfangen',null,null,'rein')`);
    await db.query(`INSERT INTO lukas_code_proposals(repo,title,summary,files,status,branch_name)
      VALUES ('sample/demo','A','old branch','[]','pending','lukas/vorschlag-1'),
        ('sample/demo','B','known decision','[]','accepted','lukas/vorschlag-2'),
        ('sample/demo','C','no decision','[]','pending',null)`);
    const proposals = (await db.query("SELECT * FROM lukas_code_proposals ORDER BY id")).rows;
    const original = (await db.query("SELECT * FROM lukas_sms ORDER BY id")).rows;
    const upgrades = [launch(url), launch(url)];
    for (const job of upgrades) assert.deepEqual(await job.done, [0, null]);
    await check(db);
    assert.deepEqual(
      (await db.query("SELECT * FROM lukas_code_proposals ORDER BY id")).rows,
      proposals.map((row) => ({ ...row, base_branch: null, submission: null })),
    );
    console.log("PASS three previous proposals retain decisions without inferred commits");
    assert.deepEqual(
      (await db.query("SELECT * FROM lukas_erfahrungen ORDER BY id")).rows,
      previousFeedback.map((row) => ({ ...row, recall_mode: "recent", recall_revision: 0 })),
    );
    await assert.rejects(db.query("UPDATE lukas_erfahrungen SET recall_mode = 'unknown'"), { code: "23514" });
    await assert.rejects(db.query("UPDATE lukas_erfahrungen SET recall_revision = -1"), { code: "23514" });
    console.log("PASS prior ratings retain their source, text, date and default scope");
    const migrated = (await db.query("SELECT * FROM lukas_sms ORDER BY id")).rows;
    assert.deepEqual(
      migrated,
      original.map((row) => ({
        ...row,
        delivery_state: null,
        delivery_code: null,
        delivery_at: null,
        delivery_checked_at: null,
        delivery_notice_id: null,
        delivery_signal: null,
        delivery_reminder_minutes: null,
        action_id: null,
      })),
    );
    const write = `UPDATE lukas_sms SET delivery_state='delivered',delivery_at=now(),delivery_code=201 WHERE id=1`;
    for (const delay of [0, 4, 10081]) {
      await assert.rejects(db.query("UPDATE lukas_sms SET delivery_reminder_minutes=$1 WHERE id=1", [delay]), { code: "23514" });
    }
    await db.query(write);
    assert.deepEqual(await launch(url).done, [0, null]);
    const state = (await db.query("SELECT status,delivery_state,delivery_code FROM lukas_sms WHERE id=1"))
      .rows[0];
    assert.deepEqual(state, { status: "SUCCESS", delivery_state: "delivered", delivery_code: 201 });
    await assert.rejects(db.query("UPDATE lukas_sms SET delivery_signal='unverified' WHERE id=1"), {
      code: "23514",
    });
    await assert.rejects(db.query("UPDATE lukas_sms SET delivery_code=999 WHERE id=1"), { code: "23514" });
    await assert.rejects(db.query("UPDATE lukas_sms SET delivery_state='unknown' WHERE id=1"), {
      code: "23514",
    });
    console.log(
      "PASS concurrent upgrade retains five legacy SMS entries, keeps duplicate references and infers no delivery",
    );
  }),
);

await withTestDatabase((url) =>
  setup(url, async (db) => {
    await prepare(db);
    await db.query("BEGIN");
    await db.query("LOCK TABLE lukas_action_attempts IN ACCESS EXCLUSIVE MODE");
    const jobs = Array.from({ length: 4 }, () => launch(url));
    const deadline = Date.now() + 40000;
    let waiting = 0;
    try {
      while (Date.now() < deadline) {
        // Read pg_locks, not a transaction-cached statistics snapshot.
        const { rows } = await db.query(`SELECT COUNT(DISTINCT pid)::int n FROM pg_locks
        WHERE database=(SELECT oid FROM pg_database WHERE datname=current_database())
        AND pid<>pg_backend_pid() AND NOT granted`);
        waiting = rows[0].n;
        if (waiting === jobs.length || jobs.some((j) => j.child.exitCode !== null)) break;
        await delay(50);
      }
    } finally {
      await db.query("ROLLBACK");
    }
    const status = await Promise.all(jobs.map((j) => j.done));
    assert.equal(waiting, 4, "All four independent processes must reach the barrier");
    for (const item of status) assert.deepEqual(item, [0, null]);
    await check(db);
    console.log("PASS four concurrent upgrades, one complete migration history, unrelated table preserved");
  }),
);

await withTestDatabase((url) =>
  setup(url, async (db) => {
    const status = await Promise.all(Array.from({ length: 4 }, () => launch(url).done));
    for (const item of status) assert.deepEqual(item, [0, null]);
    await check(db);
    console.log("PASS four simultaneous first installations, one complete migration history");
  }),
);

await withTestDatabase((url) =>
  setup(url, async (db) => {
    await prepare(db);
    await db.query(`CREATE FUNCTION interrupt_record() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'test journal failure'; END $$;
    CREATE TRIGGER interrupt BEFORE INSERT ON drizzle.__drizzle_migrations
    FOR EACH ROW EXECUTE FUNCTION interrupt_record()`);
    const [code, signal] = await launch(url).done;
    assert.equal(signal, null);
    assert.notEqual(code, 0);
    assert.equal((await db.query("SELECT 1 FROM drizzle.__drizzle_migrations")).rowCount, prior);
    assert.equal(
      (
        await db.query(`SELECT 1 FROM information_schema.columns WHERE
    table_schema='public' AND table_name='lukas_action_attempts' AND column_name='signed_receipt'`)
      ).rowCount,
      0,
    );
    await db.query("DROP TRIGGER interrupt ON drizzle.__drizzle_migrations");
    assert.deepEqual(await launch(url).done, [0, null]);
    await check(db);
    console.log(
      "PASS a rejected journal write rolls back its DDL, then a clean process completes the upgrade",
    );
  }),
);

await withTestDatabase((url) =>
  setup(url, async (db) => {
    await prepare(db);
    const original = manifest[0];
    const source = original.sql.join("--> statement-breakpoint").replace(/\r\n/g, "\n");
    const alternate =
      source.includes("\n") && source === original.sql.join("--> statement-breakpoint")
        ? source.replace(/\n/g, "\r\n")
        : source;
    const legacy = createHash("sha256").update(alternate).digest("hex");
    assert.notEqual(legacy, original.hash);
    await db.query("UPDATE drizzle.__drizzle_migrations SET hash=$1 WHERE created_at=$2", [
      legacy,
      original.folderMillis,
    ]);
    assert.deepEqual(
      await launch(url).done,
      [0, null],
      "Historical Windows and Linux checkouts must interoperate",
    );
    // A known digest for the opposite line ending must remain untouched, even
    // if an older startup already wrote an exact duplicate.
    await db.query("INSERT INTO drizzle.__drizzle_migrations(hash,created_at) VALUES($1,$2)", [
      legacy,
      original.folderMillis,
    ]);
    assert.deepEqual(await launch(url).done, [0, null]);
    assert.equal(
      (await db.query("SELECT hash FROM drizzle.__drizzle_migrations WHERE hash=$1", [legacy])).rowCount,
      2,
    );
    assert.equal(
      (await db.query("SELECT id FROM drizzle.__drizzle_migrations")).rowCount,
      manifest.length + 1,
    );
    await db.query("UPDATE drizzle.__drizzle_migrations SET hash='unexpected' WHERE created_at=$1", [
      original.folderMillis,
    ]);
    const [untrusted, exit] = await launch(url).done;
    assert.equal(exit, null);
    assert.notEqual(untrusted, 0, "Different SQL must never be treated as a line ending change");
    assert.equal(
      (await db.query("SELECT id FROM drizzle.__drizzle_migrations")).rowCount,
      manifest.length + 1,
    );
    console.log("PASS opposite line endings and previous duplicate retained, unrecognized migration held");
  }),
);

await withTestDatabase((url) =>
  setup(url, async (db) => {
    for (const sql of manifest[0].sql) await db.query(sql);
    await db.query("CREATE TABLE lukas_autonomie_stand (id integer primary key)");
    const [code, signal] = await launch(url).done;
    assert.equal(signal, null);
    assert.notEqual(code, 0);
    assert.equal(
      (await db.query("SELECT to_regclass('drizzle.__drizzle_migrations') name")).rows[0].name,
      null,
    );
    assert.equal((await db.query("SELECT data FROM other_app")).rows[0].data, "unchanged");
    assert.equal((await db.query("SELECT to_regclass('public.lukas_versand') name")).rows[0].name, null);
    console.log("PASS partial legacy schema held without recording a misleading baseline");
  }),
);
