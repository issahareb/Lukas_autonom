// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Manual or CI only. Supply a local, disposable ADMIN_DATABASE_URL and
// match both PostgreSQL client tools to the server's major version.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { withTestDatabase } from "./disposable.mjs";

await withTestDatabase(async url => {
  const dir = mkdtempSync(join(tmpdir(), "restore-fixture-"));
  const invoke = (file, success) => {
    const child = spawnSync(process.execPath, [fileURLToPath(new URL("./backup-probe.mjs", import.meta.url))], {
      env: { PATH: process.env.PATH, TMPDIR: dir, DATABASE_URL: url, PROBE_DUMP: file },
      encoding: "utf8", timeout: 45_000,
    });
    const pass = new URL(url).password;
    if (pass) assert(!child.stdout.includes(url) && !child.stderr.includes(url), "Leaked fixture address");
    assert.equal(child.status, success ? 0 : 1);
    assert.equal(child.stderr, "");
    assert(child.stdout.startsWith("BACKUP_PROBE "));
    const record = JSON.parse(child.stdout.slice("BACKUP_PROBE ".length));
    assert.equal(record.ok, success);
    return record;
  };
  const db = new pg.Client({ connectionString: url });
  try {
    await db.connect();
    const archived = join(dir, "do-not-change.dump");
    const fresh = join(dir, "new copy.dump");
    invoke(fresh, false);
    await db.query('CREATE TABLE public."lukas_sample" (id int); INSERT INTO lukas_sample VALUES (1), (2)');
    writeFileSync(archived, "previous backup");
    invoke(archived, false);
    assert.equal(readFileSync(archived, "utf8"), "previous backup");
    const result = invoke(fresh, true);
    assert.equal(result.tabellen, 1);
    assert.equal(result.zeilen, 2);
    assert.deepEqual(result.abweichungen, []);
    assert.equal(statSync(fresh).size, result.dumpBytes);
    if (process.platform !== "win32") assert.equal(statSync(fresh).mode & 0o077, 0);
    assert.equal((await db.query("SELECT * FROM lukas_sample")).rowCount, 2);
  } finally {
    await db.end();
    rmSync(dir, { recursive: true, force: true });
  }
});
console.log("PASS empty source refused, previous dump intact, new private archive and live source checked");
