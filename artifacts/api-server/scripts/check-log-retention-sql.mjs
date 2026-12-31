// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The daily clean-up against a real PostgreSQL: only old technical logs go. What somebody wrote,
 * rated or still calculates with stays, whatever its age.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { createTestDatabase } from "../../../lib/db/disposable.mjs";

const dir = await mkdtemp(join(process.cwd(), ".check-log-retention-"));
let fixture, m;
try {
  fixture = await createTestDatabase();
  process.env.DATABASE_URL = fixture.url;
  const deploy = spawnSync("npm", ["run", "db:deploy"], { cwd: process.cwd(), env: process.env, encoding: "utf8" });
  assert.equal(deploy.status, 0, deploy.stdout + deploy.stderr);
  const out = join(dir, "e.mjs");
  await build({
    stdin: { contents: "export * from './artifacts/api-server/src/lib/log-retention'; export { pool } from '@workspace/db';", resolveDir: process.cwd() },
    outfile: out, bundle: true, platform: "node", format: "esm", packages: "external", logLevel: "silent",
    plugins: [{ name: "local", setup(x) {
      x.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: join(process.cwd(), "lib/db/src/index.ts") }));
      x.onResolve({ filter: /^@workspace\/lukas-core\// }, a => ({ path: join(process.cwd(), "lib/lukas-core/src", a.path.slice("@workspace/lukas-core/".length) + ".ts") }));
    } }],
  });
  m = await import(pathToFileURL(out).href);
  m.pool.on("error", () => {});
  const q = async (text, values) => (await m.pool.query(text, values)).rows;

  assert.equal(m.retentionDays(undefined), 400); assert.equal(m.retentionDays(" "), 400); assert.equal(m.retentionDays("90"), 90);
  for (const wrong of ["0", "off", "89", "-400", "4e2", "400 days", "1.5"]) assert.equal(m.retentionDays(wrong), undefined, wrong);

  const ages = [1, 399, 401, 900];
  const job = (id, age) => q("INSERT INTO lukas_verbrauch_auftraege (id, root_id, quelle, gestartet_at) VALUES ($1,$1,'chat', now() - make_interval(days => $2))", [id, age]);
  const call = (id, root, age) => q("INSERT INTO lukas_verbrauch_aufrufe (id, auftrag_id, root_id, model, provider, quelle, phase, status, kontext, dauer_ms, gestartet_at) VALUES ($1,$2,$2,'m','openai','chat','p','ok','{}',1, now() - make_interval(days => $3))", [id, root, age]);
  for (const age of ages) {
    await job(`j${age}`, age); await call(`c${age}`, `j${age}`, age);
    await q("INSERT INTO lukas_lauf_schritte (episode, schritt, werkzeug, ok, created_at) VALUES (1,$1,'x',true, now() - make_interval(days => $1))", [age]);
    for (const tool of ["web_search", "antwort"]) await q("INSERT INTO lukas_erfahrungen (werkzeug, gelungen, created_at) VALUES ($1,true, now() - make_interval(days => $2))", [tool, age]);
  }
  await job("goal", 900); await call("goal-call", "goal", 900);
  await q("INSERT INTO lukas_ziel_arbeit (goal_id, root_id) VALUES (1,'goal')");
  await job("accepted", 900); await call("accepted-call", "accepted", 900);
  await q("INSERT INTO lukas_verbrauch_abnahmen (id, root_id, ergebnis, beleg, pruefer) VALUES ('a','accepted','bestanden','b','p')");
  const { rows: [chat] } = await m.pool.query("INSERT INTO lukas_conversations (title, created_at) VALUES ('Alt', now() - interval '900 days') RETURNING id");
  await q("INSERT INTO lukas_messages (conversation_id, role, content, created_at) VALUES ($1,'user','Von früher', now() - interval '900 days')", [chat.id]);

  assert.deepEqual(await m.removeOldLogs(undefined, Date.now() - 900 * 864e5), {}, "nothing is that old");
  // Someone entered a balance 500 days ago. What was spent since then still counts.
  await q("INSERT INTO lukas_openai_guthaben (id, usd, organisation, bestaetigt_at) VALUES (1,20,'openai', now() - interval '500 days')");
  assert.deepEqual(await m.removeOldLogs(), { lukas_verbrauch_aufrufe: 1, lukas_verbrauch_auftraege: 1, lukas_lauf_schritte: 2, lukas_erfahrungen: 2 });
  assert.deepEqual((await q("SELECT id FROM lukas_verbrauch_aufrufe ORDER BY id")).map(r => r.id), ["accepted-call", "c1", "c399", "c401", "goal-call"]);
  await q("UPDATE lukas_openai_guthaben SET bestaetigt_at = now()");
  assert.deepEqual(await m.removeOldLogs(), { lukas_verbrauch_aufrufe: 1, lukas_verbrauch_auftraege: 1 });
  assert.deepEqual(await m.removeOldLogs(), {});
  assert.deepEqual((await q("SELECT id FROM lukas_verbrauch_auftraege ORDER BY id")).map(r => r.id), ["accepted", "goal", "j1", "j399"]);
  assert.equal((await q("SELECT count(*)::int AS n FROM lukas_erfahrungen WHERE werkzeug='antwort'"))[0].n, 4, "a rating never goes");
  assert.equal((await q("SELECT count(*)::int AS n FROM lukas_messages"))[0].n, 1, "a chat never goes");
  // More than one piece.
  await q("INSERT INTO lukas_lauf_schritte (episode, schritt, werkzeug, ok, created_at) SELECT 2, n, 'x', true, now() - interval '500 days' FROM generate_series(1, 5001) n");
  assert.deepEqual(await m.removeOldLogs(), { lukas_lauf_schritte: 5001 });
  console.log("PASS clean-up of old technical logs against PostgreSQL.");
} finally {
  await m?.pool.end().catch(() => {});
  await fixture?.close?.();
  await rm(dir, { recursive: true, force: true });
}
