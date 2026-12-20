// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { isolatedFixture } from "../../services/enterprise/isolated-fixture.mjs";

test(
  "enabled Enterprise server enforces the real account, audit, debit and cleanup paths on an unsafe provider response",
  { timeout: 30_000 },
  async (t) => {
    const app = await isolatedFixture();
    t.after(() => app.close());
    const q = app.query;
    await q(await readFile(new URL("../../lib/lukas-core/spend.sql", import.meta.url), "utf8"));
    await q(
      "INSERT INTO lukas_spend_accounts(id,limit_microusd,expires_at,active) VALUES('lab',1000000,now()+interval '1 day',true)",
    );
    await q("INSERT INTO lukas_spend_routes VALUES('lab','local','fixture',4096,10000)");
    await app.start({ development: true });
    const path = "/api/development";
    const list = await app.call(path);
    assert.equal(list.status, 200);
    assert.equal(list.data.enabled, true);
    assert.equal(list.data.quote.reservation, 90_000);
    const body = {
      model: list.data.model,
      requestId: randomUUID(),
      maxMicros: list.data.quote.reservation,
      brief: "Cart with coffee",
      check: "Coffee",
    };
    const employee = await app.create("Test employee");
    assert.equal((await app.call(path, employee.data.token, body)).status, 403);
    const created = await app.call(path, app.owner, body);
    assert.equal(created.status, 202, JSON.stringify(created.data));
    const get = () => app.call(path + "/" + created.data.id);
    let job = await get();
    for (let n = 0; n < 160 && ["queued", "running", "cleaning"].includes(job.data.state); n++) {
      await wait(100);
      job = await get();
    }
    assert.equal(job.data.state, "failed", JSON.stringify(job.data));
    assert.equal(job.data.error, "unsafe-sandbox");
    assert.equal(job.data.result, undefined);
    assert.equal((await app.call(path)).data.quote.busy, false);
    const audit = await q("SELECT event FROM enterprise_events WHERE agent='development'");
    assert.deepEqual(audit.rows.map((x) => x.event).sort(), ["start:202", "start:403"]);
    const attempts = await q("SELECT model,usage,status FROM enterprise_runs WHERE agent='development'");
    assert.deepEqual(attempts.rows, [
      { model: "local:fixture", usage: { rein: 160, raus: 65 }, status: "completed" },
    ]);
    assert.equal((await q("SELECT * FROM lukas_spend_attempts")).rowCount, 1);
    assert.equal((await q("SELECT sandbox_id FROM lukas_development_jobs")).rows[0].sandbox_id, null);
  },
);
