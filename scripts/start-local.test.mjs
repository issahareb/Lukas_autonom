// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Real loopback PGlite for persistence and wire checks. Sandboxed child
// scripts stand in for deployments and record which entry point ran.
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import pg from "pg";
import * as embedded from "../lib/db/pglite.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const pglite = join(root, "lib", "db", "pglite.mjs");
const launcher = join(root, "scripts", "start-local.mjs");
const script = JSON.parse(await readFile(join(root, "package.json"), "utf8")).scripts;
const startPglite = embedded.startPglite || embedded.startePglite;

async function scratch(t, folder = tmpdir()) {
  const dir = await mkdtemp(join(folder, "Lukas #1 – Süd 100% & co "));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function launch(cwd, args, extra = {}) {
  const child = spawn(process.execPath, args, {
    cwd, stdio: ["ignore", "pipe", "pipe"],
    env: { HOME: cwd, PATH: process.env.PATH, ...extra },
  });
  const result = once(child, "close");
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding("utf8");
    stream.on("data", data => { output += data; });
  }
  const timer = setTimeout(() => child.kill("SIGKILL"), 30000);
  child.once("close", () => clearTimeout(timer));
  return {
    result, output: () => output,
    firstLine: () => Promise.race([once(lines, "line").then(([line]) => line), result.then(() => "")]),
    signal: signal => child.kill(signal),
  };
}

async function setup(t, migration = 'console.log("MIGRATED")') {
  const dir = await scratch(t);
  await Promise.all(["scripts", "lib/db", "artifacts/api-server/dist"].map(folder =>
    mkdir(join(dir, folder), { recursive: true })));
  await copyFile(launcher, join(dir, "scripts/start-local.mjs"));
  await writeFile(join(dir, "lib/db/deploy.mjs"), migration);
  await writeFile(join(dir, "artifacts/api-server/dist/index.mjs"), 'console.log("SERVER STARTED")');
  return dir;
}

const fakeURL = "postgresql://test:NEVER_SHOW@127.0.0.1:1/placeholder";

test("the English local command cannot apply migrations to an inherited database", async t => {
  const dir = await setup(t);
  assert.equal(script["start:local"], "node scripts/start-local.mjs --embedded");
  assert.equal(script["start:lokal"], "node scripts/start-local.mjs");
  const child = launch(dir, script["start:local"].split(" ").slice(1), { DATABASE_URL: fakeURL });
  assert.equal((await child.result)[0], 1);
  assert.match(child.output(), /unset DATABASE_URL/i);
  assert.doesNotMatch(child.output(), /NEVER_SHOW|MIGRATED|SERVER STARTED/);
});

test("the old command still deploys once for an explicitly configured database", async t => {
  const dir = await setup(t);
  const child = launch(dir, ["scripts/start-local.mjs"], { DATABASE_URL: fakeURL });
  assert.equal((await child.result)[0], 0);
  assert.match(child.output(), /MIGRATED\s+SERVER STARTED/);
  assert.doesNotMatch(child.output(), /NEVER_SHOW/);
});

test("a failed migration never starts a server", async t => {
  const dir = await setup(t, "process.exit(19)");
  const child = launch(dir, ["scripts/start-local.mjs"], { DATABASE_URL: fakeURL });
  assert.equal((await child.result)[0], 19);
  assert.doesNotMatch(child.output(), /NEVER_SHOW|SERVER STARTED/);
  assert.match(child.output(), /migration|schema/i);
});

test("cancelling during a successful migration cannot start a server", { skip: process.platform === "win32" }, async t => {
  const dir = await setup(t, `
    process.once("SIGTERM", () => process.exit(0));
    setTimeout(() => process.exit(1), 10000);
    console.log("STOP HERE");`);
  const child = launch(dir, ["scripts/start-local.mjs"], { DATABASE_URL: fakeURL });
  const ready = await new Promise(resolve => {
    const poll = setInterval(() => {
      if (child.output().includes("STOP HERE")) { clearInterval(poll); resolve(true); }
    }, 20);
    child.result.then(() => { clearInterval(poll); resolve(false); });
  });
  assert.ok(ready);
  child.signal("SIGTERM");
  const [code] = await child.result;
  assert.doesNotMatch(child.output(), /SERVER STARTED/);
  assert.equal(code, 143);
});

test("the direct database CLI starts in paths with Unicode, spaces, # and %", async t => {
  const dir = await scratch(t, dirname(pglite));
  await copyFile(pglite, join(dir, "database.mjs"));
  const child = launch(dir, ["database.mjs"]);
  try {
    const line = await child.firstLine();
    assert.match(line, /^postgresql:\/\/postgres@127\.0\.0\.1:[1-9]\d*\/postgres\?sslmode=disable$/);
    const db = new pg.Client({ connectionString: line, connectionTimeoutMillis: 2500 });
    try {
      await db.connect();
      assert.equal((await db.query("SELECT 17 AS value")).rows[0].value, 17);
    } finally { await db.end(); }
  } finally {
    child.signal("SIGTERM");
    await child.result;
  }
});

test("port zero exposes the actual bound loopback socket", async t => {
  const db = await startPglite({ port: 0 });
  t.after(() => db.stop());
  const address = new URL(db.url);
  assert.equal(address.hostname, "127.0.0.1");
  assert.ok(+address.port > 0);
  const client = new pg.Client({ connectionString: db.url, connectionTimeoutMillis: 2500 });
  try {
    await client.connect();
    assert.equal((await client.query("SELECT 37 AS value")).rows[0].value, 37);
  } finally { await client.end(); }
});

test("the English entry point reads data saved via the existing directory option", async t => {
  const directory = join(await scratch(t), "local");
  const original = await embedded.startePglite({ ordner: directory });
  try {
    const client = new pg.Client({ connectionString: original.url });
    try {
      await client.connect();
      await client.query("CREATE TABLE fixture(id int primary key)");
      await client.query("INSERT INTO fixture VALUES (23)");
    } finally { await client.end(); }
  } finally { await original.stop(); }
  assert.equal(typeof embedded.startPglite, "function");
  const reopened = await embedded.startPglite({ directory, maxConnections: 5 });
  try {
    await assert.rejects(embedded.startePglite({ ordner: directory }), /already in use/i);
    const client = new pg.Client({ connectionString: reopened.url });
    try {
      await client.connect();
      assert.equal((await client.query("SELECT id FROM fixture")).rows[0].id, 23);
    } finally { await client.end(); }
  } finally { await Promise.all([reopened.stop(), reopened.stop()]); }
  await assert.rejects(stat(directory + ".sperre"), { code: "ENOENT" });
});

test("a replacement lock belongs to its new owner, including after stop", async t => {
  const directory = join(await scratch(t), "local");
  const db = await startPglite({ ordner: directory });
  const path = directory + ".sperre";
  try {
    await rename(path, path + ".stale");
    await writeFile(path, String(process.pid), { flag: "wx" });
  } finally { await db.stop(); }
  assert.equal(await readFile(path, "utf8"), String(process.pid));
});

test("conflicting database locations or connection limits fail before opening files", async t => {
  const parent = await scratch(t);
  const location = join(parent, "old");
  for (const options of [
    { ordner: location, directory: join(parent, "new") },
    { maxConnections: 4, maxVerbindungen: 2 },
  ]) {
    await assert.rejects(async () => {
      const db = await startPglite(options);
      await db.stop();
    }, /conflicting/i);
  }
  await assert.rejects(stat(location), { code: "ENOENT" });
});

test("missing builds explain the next command in English", async t => {
  const dir = await setup(t);
  await rm(join(dir, "artifacts/api-server/dist/index.mjs"));
  const child = launch(dir, ["scripts/start-local.mjs", "--embedded"]);
  assert.equal((await child.result)[0], 1);
  assert.match(child.output(), /not been built.*npm run build/i);
});

test("an embedded launch rejects ambiguous settings and preserves safe local defaults", async t => {
  const dir = await setup(t);
  await writeFile(join(dir, "lib/db/pglite.mjs"), `
    export async function startPglite({directory}) {
      console.log("OPENED", directory);
      return {url:"postgresql://test@127.0.0.1:1/test", stop: async () => console.log("CLOSED")};
    }`);
  await writeFile(join(dir, "artifacts/api-server/dist/index.mjs"), `
    const {PORT, LUKAS_HOST_APPROVAL, LUKAS_DATENBANK, LUKAS_ROLLE} = process.env;
    console.log("API", PORT, LUKAS_HOST_APPROVAL, LUKAS_DATENBANK, LUKAS_ROLLE || "single");`);
  const conflict = launch(dir, ["scripts/start-local.mjs", "--embedded"], {
    LUKAS_DATENORDNER: "old", LUKAS_PGLITE_DIR: "new",
  });
  assert.equal((await conflict.result)[0], 1);
  assert.match(conflict.output(), /Conflicting/);
  assert.doesNotMatch(conflict.output(), /OPENED|MIGRATED/);
  const child = launch(dir, ["scripts/start-local.mjs", "--embedded"], { LUKAS_ROLLE: "worker" });
  assert.equal((await child.result)[0], 0);
  assert.ok(child.output().includes(join(dir, ".lukas-daten", "postgres")));
  assert.match(child.output(), /API 5000 true pglite single\s+CLOSED/);
});

test("a stale PID can be reclaimed, an unreadable owner cannot", async t => {
  const dir = join(await scratch(t), "local");
  const lock = dir + ".sperre";
  await writeFile(lock, "unknown");
  await assert.rejects(startPglite({ directory: dir }), /Invalid database lock/);
  assert.equal(await readFile(lock, "utf8"), "unknown");
  const expired = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  await once(expired, "exit");
  await writeFile(lock, String(expired.pid));
  const db = await startPglite({ directory: dir });
  try {
    assert.equal(await readFile(lock, "utf8"), String(process.pid));
  } finally { await db.stop(); }
  await assert.rejects(stat(lock), { code: "ENOENT" });
});

test("a refused socket releases the local database directory for the next launch", async t => {
  const directory = join(await scratch(t), "local");
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  try {
    await assert.rejects(startPglite({ directory, port: listener.address().port }), { code: "EADDRINUSE" });
    await assert.rejects(stat(directory + ".sperre"), { code: "ENOENT" });
    const retry = await startPglite({ directory });
    await retry.stop();
  } finally {
    listener.close();
  }
});
