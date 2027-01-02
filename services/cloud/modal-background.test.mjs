// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// ADMIN_DATABASE_URL points at a disposable PostgreSQL instance. All compute is a stand-in.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { bundle, service } from "./build.mjs";

const fixtures = {
  name: "modal-routing-fixtures",
  setup(build) {
    build.onResolve({ filter: /^(?:\.\/modal|fixture-modal)$/ }, args => {
      if (args.path === "fixture-modal" || /\/(chat|memory-encoder)\.ts$/.test(args.importer))
        return { namespace: "fixture", path: "compute" };
    });
    build.onResolve({ filter: /^node:fs$/ }, args => {
      if (args.importer.endsWith("/memory-encoder.ts")) return { namespace: "fixture", path: "encoder" };
    });
    build.onLoad({ filter: /.*/, namespace: "fixture" }, ({path}) => ({
      contents: path === "encoder" ? "export const existsSync = () => true;" : `
        export const fixture = { calls: [], next: undefined };
        export const modalConfigured = () => true;
        export const modalAllowed = async () => true;
        export async function modalCompute(pool, request) {
          fixture.calls.push(request);
          return fixture.next?.(request);
        }`,
    }));
  },
};

test("Modal background jobs and memory indexing stay isolated and never retry on a paid model", async t => {
  const admin = new URL(process.env.ADMIN_DATABASE_URL);
  const name = "modal_aux_" + randomUUID().replaceAll("-", "");
  const client = new pg.Client({ connectionString: admin.toString() });
  const dir = mkdtempSync(path.join(service, ".modal-aux-"));
  const oldMode = process.env.LUKAS_POOL_MODE;
  let pool, created = false;
  try {
    delete process.env.LUKAS_POOL_MODE;
    const outfile = path.join(dir, "bundle.mjs");
    await bundle({ outfile, outExtension: undefined, plugins: [fixtures],
      external: ["*.node", "undici", "nodemailer", "pg-native", "pg", "pino", "pino-pretty", "jose", "express", "multer", "ws", "playwright"],
      stdin: { resolveDir: service, loader: "ts",
      contents: `export { openDb } from "./src/db"; export { indexMemories } from "./src/memory-encoder";
        export { Chats } from "./src/chat"; export { Jobs } from "./src/jobs";
        export { siteTask } from "./src/meet"; export { fixture } from "fixture-modal";` } });
    const m = await import(pathToFileURL(outfile).href);
    await client.connect();
    await client.query("CREATE DATABASE " + name);
    created = true;
    admin.pathname = "/" + name;
    pool = await m.openDb(admin.toString());
    const a = randomUUID(), b = randomUUID(), email = "test@example.com";
    await pool.query("INSERT INTO accounts(id) VALUES($1),($2)", [a, b]);
    await pool.query("INSERT INTO identities(account_id,provider,subject) VALUES($1,'email',$2)", [a, email]);
    const jobs = new m.Jobs(pool), { fixture } = m;
    const chats = new m.Chats(pool, { jobs: true, grants: new Map([[email, "pro"]]), freeModels: [] }, {}, jobs);

    await t.test("one owner, no held transaction, deletion and expiry win over late vectors", async () => {
      await pool.query("INSERT INTO facts(account_id,text) VALUES($1,'Alpha'),($2,'Beta'),($1,'Gamma')", [a,b]);
      fixture.next = async () => {
        await pool.query("DELETE FROM facts WHERE account_id=$1 AND text='Alpha'", [a]);
        return { bits: ["0".repeat(384), "1".repeat(384)] };
      };
      await m.indexMemories(pool);
      const [first] = fixture.calls;
      assert.deepEqual([first.account, first.operation, first.input.texts], [a, "embed", ["Alpha", "Gamma"]]);
      assert.deepEqual((await pool.query("SELECT text,memory_bits FROM facts ORDER BY id")).rows,
        [{ text: "Beta", memory_bits: null }, { text: "Gamma", memory_bits: "1".repeat(384) }]);
      let competing, held;
      fixture.next = async () => {
        held = (await pool.query("SELECT FROM memory_encoder_lease WHERE expires_at>now()")).rowCount;
        competing = await m.indexMemories(pool, async () => ["0".repeat(384)]);
        await pool.query("UPDATE memory_encoder_lease SET token=gen_random_uuid()");
        return { bits: ["1".repeat(384)] };
      };
      await m.indexMemories(pool);
      assert.equal(held, 1);
      assert.equal(competing, false);
      assert.equal((await pool.query("SELECT memory_bits FROM facts WHERE account_id=$1", [b])).rows[0].memory_bits, null);
      await pool.query("UPDATE memory_encoder_lease SET expires_at=now()-interval '1 second'");
      await m.indexMemories(pool, async () => ["0".repeat(384)]);
      assert.equal((await pool.query("SELECT memory_bits FROM facts WHERE account_id=$1", [b])).rows[0].memory_bits, "0".repeat(384));
    });

    await t.test("website facts use just the public material and never write memories", async () => {
      const material = "Eine Bäckerei aus Essen backt täglich frisches Brot.";
      fixture.next = () => ({ text: "- Die Bäckerei ist in Essen." });
      assert.equal(await chats.aside(a, m.siteTask("de"), material), "- Die Bäckerei ist in Essen.");
      assert.deepEqual(fixture.calls.at(-1).input, { instruction: m.siteTask("de"), text: material });
      assert.equal((await pool.query("SELECT FROM facts WHERE account_id=$1", [a])).rowCount, 1);
    });

    const instruction = "Fasse den folgenden Text zusammen: Die Bäckerei im Dorf öffnet jeden Morgen ganz früh. Sie backt knusprige Brote für die Menschen im Ort. Am Sonntag bleibt sie geschlossen.";
    const queue = () => pool.query(`INSERT INTO jobs(account_id,title,instruction,at,days,zone,language,next_at,due_at)
      VALUES($1,'Auszug',$2,'08:00','{}','UTC','de',now(),now()) RETURNING id`, [a, instruction]);
    const run = async () => { await jobs.tick(job => chats.work(job)); await jobs.settled(); };

    await t.test("a summary uses the run UUID and a timeout cannot produce a paid retry", async () => {
      const { rows: [{ id }] } = await queue();
      fixture.next = () => undefined;
      await run();
      const { rows: [job] } = await pool.query("SELECT r.id, r.state, j.next_at, j.conversation_id FROM jobs j JOIN runs r ON r.job_id=j.id WHERE j.id=$1", [id]);
      assert.deepEqual([fixture.calls.at(-1).requestId, fixture.calls.at(-1).input.text], [job.id, instruction]);
      assert.deepEqual([job.state, job.next_at, job.conversation_id], ["unavailable", null, null]);
      assert.equal((await pool.query("SELECT FROM charges WHERE paid")).rowCount, 0);
    });

    await t.test("a lost worker cannot resubmit a pinned request", async () => {
      const { rows: [{ id }] } = await queue();
      await pool.query(`INSERT INTO runs(job_id,due_at,worker,held_until,tries,state)
        SELECT id,due_at,gen_random_uuid(),now()-interval '1 second',1,'modal' FROM jobs WHERE id=$1`, [id]);
      const count = fixture.calls.length;
      await run();
      assert.equal(fixture.calls.length, count);
      assert.equal((await pool.query("SELECT state FROM runs WHERE job_id=$1", [id])).rows[0].state, "unavailable");
    });
  } finally {
    if (oldMode === undefined) delete process.env.LUKAS_POOL_MODE;
    else process.env.LUKAS_POOL_MODE = oldMode;
    await pool?.end();
    if (created) await client.query("DROP DATABASE " + name);
    await client.end();
    rmSync(dir, {recursive:true, force:true});
  }
});
