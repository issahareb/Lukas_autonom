// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

if (process.argv[2] !== "--test") {
  assert.ok(process.env.ADMIN_DATABASE_URL);
  const admin = new pg.Client({
    connectionString: process.env.ADMIN_DATABASE_URL,
  });
  const name = "team_check_" + randomUUID().replaceAll("-", "");
  const test = new URL(process.env.ADMIN_DATABASE_URL);
  test.pathname = "/" + name;
  await admin.connect();
  await admin.query("CREATE DATABASE " + name);
  try {
    const child = spawnSync(
      process.execPath,
      ["--import", "tsx", fileURLToPath(import.meta.url), "--test"],
      {
        env: {
          PATH: process.env.PATH,
          DATABASE_URL: test.href,
          NODE_ENV: "production",
          LUKAS_SPEND_ACCOUNT: "qa",
          LUKAS_SUBAGENT_RESERVE_MICROUSD: "30",
        },
        timeout: 60000,
        encoding: "utf8",
      },
    );
    assert.equal(
      child.status,
      0,
      (child.stderr ?? "").replaceAll(test.href, "[db]").slice(-1200),
    );
    console.log(
      "PASS whole-team reservations, per-child caps, serial barriers, max 3 readers, rollback, cancellation and closed scopes",
    );
  } finally {
    await admin.query("DROP DATABASE " + name + " WITH (FORCE)");
    await admin.end();
  }
} else {
  assert.match(
    new URL(process.env.DATABASE_URL).pathname,
    /^\/team_check_[a-f0-9]{32}$/,
  );
  const { pool } = await import("@workspace/db");
  const { reserveModelAttempt } =
    await import("@workspace/lukas-core/verbrauch/reservierung");
  const { withDelegationHolds } =
    await import("@workspace/lukas-core/verbrauch/delegation-budget");
  const { budgetedBatch, safeReader, runTeamBatch, withRepairBudget } =
    await import("../src/lib/team-batch.ts");
  const q = (sql, args) => pool.query(sql, args);
  const status = async () =>
    (
      await q(
        "SELECT reserved_microusd::int AS debit, (SELECT count(*)::int FROM lukas_delegation_holds) AS holds, (SELECT count(*)::int FROM lukas_spend_attempts) AS attempts FROM lukas_spend_accounts",
      )
    ).rows[0];
  const route = {
    provider: "local",
    model: "fixture",
    profile: "general",
    reason: "test",
  };
  const charge = () => reserveModelAttempt(route, 10);
  const profiles = {
    reader: { tools: ["query_memory", "fetch_url"] },
    reviewer: { tools: ["execute_command"] },
  };
  const member = (name) => ({
    name: "ask_subagent",
    arguments: JSON.stringify({ agent: name, auftrag: "Test" }),
  });
  const batch = [
    "reader",
    "reader",
    "reader",
    "reader",
    "reviewer",
    "custom",
    "reader",
  ].map(member);
  try {
    for (const file of ["spend.sql", "delegation-budget.sql"])
      await q(
        await readFile(
          new URL("../../../lib/lukas-core/" + file, import.meta.url),
          "utf8",
        ),
      );
    await q(
      "INSERT INTO lukas_spend_accounts(id,limit_microusd,active,expires_at) VALUES ('qa',200,true,now()+interval '1 hour'); INSERT INTO lukas_spend_routes VALUES ('qa','local','fixture',10,10)",
    );
    assert.ok(
      safeReader(profiles.reader) &&
        !safeReader(profiles.reviewer) &&
        !safeReader(undefined),
    );
    let calls = 0;
    await assert.rejects(
      budgetedBatch(batch, async () => calls++, {}, profiles),
      /Gesamtbudget/,
    );
    assert.equal(calls, 0);
    assert.deepEqual(await status(), { debit: 0, holds: 0, attempts: 0 });
    await q("UPDATE lukas_spend_accounts SET limit_microusd=210");
    let active = 0,
      peak = 0,
      writer = false;
    const results = await budgetedBatch(
      batch,
      async (c) => {
        const i = batch.indexOf(c);
        if (i === 4 || i === 5) {
          assert.equal(active, 0);
          writer = true;
        } else assert.equal(writer, false);
        active++;
        peak = Math.max(active, peak);
        assert.equal((await status()).debit, 210);
        await charge();
        if (i === 0) {
          await assert.rejects(reserveModelAttempt(route, 11), /Teilbudget/);
          const attempts = await Promise.allSettled([
            charge(),
            charge(),
            charge(),
            charge(),
          ]);
          assert.equal(
            attempts.filter((x) => x.status === "fulfilled").length,
            2,
          );
        }
        active--;
        writer = false;
        return i;
      },
      { concurrency: 8 },
      profiles,
    );
    assert.equal(peak, 3);
    assert.deepEqual(results, [0, 1, 2, 3, 4, 5, 6]);
    assert.deepEqual(await status(), { debit: 90, holds: 0, attempts: 9 });
    // Two batches race for the same remaining funds. A held budget cannot
    // be used by another process or by a non-delegated request.
    let later;
    await withDelegationHolds(4, async (within) => {
      await assert.rejects(
        withDelegationHolds(1, async () => assert.fail()),
        /Gesamtbudget/,
      );
      await assert.rejects(charge(), /Budget/);
      await within(0, async () => {
        const { AsyncLocalStorage } = await import("node:async_hooks");
        later = AsyncLocalStorage.bind(charge);
        await charge();
      });
      assert.throws(() => within(0, async () => {}), /Teilreservierung/);
    });
    await assert.rejects(later(), /Teilreservierung/);
    assert.deepEqual(await status(), { debit: 100, holds: 0, attempts: 10 });
    await assert.rejects(
      budgetedBatch(
        [member("reader")],
        async () => {
          await charge();
          throw Error("transport");
        },
        {},
        profiles,
      ),
      /transport/,
    );
    assert.deepEqual(await status(), { debit: 110, holds: 0, attempts: 11 });
    await assert.rejects(
      budgetedBatch(
        [member("reader")],
        charge,
        { signal: AbortSignal.abort() },
        profiles,
      ),
      { name: "AbortError" },
    );
    assert.deepEqual(await status(), { debit: 110, holds: 0, attempts: 11 });
    await q(
      "ALTER TABLE lukas_spend_attempts ADD CONSTRAINT block_attempt CHECK(false) NOT VALID",
    );
    await assert.rejects(
      budgetedBatch([member("reader")], charge, {}, profiles),
      { code: "23514" },
    );
    assert.deepEqual(await status(), { debit: 110, holds: 0, attempts: 11 });
    // A real built-in role must use the same path. No inference is needed.
    const realBatch = ["analyst", "texter", "code_reviewer"].map(member);
    const held = await runTeamBatch(
      realBatch,
      async () => (await status()).holds,
    );
    assert.deepEqual(held, [3, 3, 3]);

    const { helperTools } = await import("../src/lib/subagent-profiles.ts");
    assert.deepEqual(
      helperTools([
        "ask_subagent",
        "fix_error",
        "mcp_call",
        "mcp_find_tool",
        "create_subagent",
        "query_memory",
      ]),
      ["query_memory"],
    );
    await q("ALTER TABLE lukas_spend_attempts DROP CONSTRAINT block_attempt");
    const direct = { name: "fix_error", arguments: "{}" };
    const viaMcp = {
      name: "mcp_call",
      arguments: '{"tool":"fix_error","args":{}}',
    };
    const repair = () =>
      withRepairBudget(async (within) => {
        for (let i = 0; i < 3; i++) await within(i, charge);
      });
    let count = 0;
    for (const action of [direct, viaMcp]) {
      await assert.rejects(
        runTeamBatch([member("analyst"), action], async () => {
          count++;
        }),
        /Gesamtbudget/,
      );
    }
    assert.equal(count, 0);
    assert.deepEqual(await status(), { debit: 110, holds: 0, attempts: 11 });
    await q("UPDATE lukas_spend_accounts SET limit_microusd=320");
    await runTeamBatch([member("texter"), viaMcp, direct], async (c) => {
      assert.equal((await status()).holds, 7);
      if (c.name === "ask_subagent") return charge();
      await withRepairBudget(async (within) => {
        assert.throws(() => within(3, charge), /Reparaturphase/);
        assert.throws(() => within(-1, charge), /Reparaturphase/);
      });
      return repair();
    });
    assert.deepEqual(await status(), { debit: 180, holds: 0, attempts: 18 });
    // Self-healing invokes repair directly, outside of the chat scheduler.
    await repair();
    assert.deepEqual(await status(), { debit: 210, holds: 0, attempts: 21 });
    await q("UPDATE lukas_spend_accounts SET limit_microusd=299");
    await assert.rejects(repair(), /Gesamtbudget/);
    assert.deepEqual(await status(), { debit: 210, holds: 0, attempts: 21 });
    delete process.env.LUKAS_SPEND_ACCOUNT;
    await assert.rejects(
      budgetedBatch([member("reader")], charge, {}, profiles),
      /Budget/,
    );
  } finally {
    await pool.end();
  }
}
