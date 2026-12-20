// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";
if (!process.argv[2]) {
  await withPostgres(async (_db, url) => {
    const report = runInFixture(url, [
      "--import",
      "tsx",
      fileURLToPath(import.meta.url),
      "worker",
    ]);
    const summary = report
      .split("\n")
      .filter((line) => line.startsWith("PASS"));
    assert.ok(summary.length);
    console.log(summary.join("\n"));
  });
} else {
  const url = privateUrl(process.env.DATABASE_URL);
  isolate();
  Object.assign(process.env, {
    DATABASE_URL: url.href,
    NODE_ENV: "production",
    LUKAS_BACKGROUND_PAUSED: "true",
  });
  const { pool } = await import("@workspace/db");
  const q = (query, args) => pool.query(query, args);
  const failures = [];
  const check = async (label, run) => {
    try {
      await run();
      console.log("PASS", label);
    } catch (err) {
      failures.push(label + ": " + String(err.message).slice(0, 128));
    }
  };
  try {
    const { readFile } = await import("node:fs/promises");
    const { plannedBrief } = await import("../../src/lib/goal-planner.ts");
    const { withinPlan } =
      await import("@workspace/lukas-core/usage/goal-budget");
    const { runTeamBatch } = await import("../../src/lib/team-batch.ts");
    const { withWorkProgress, planWorkBatch } =
      await import("../../src/lib/work-progress.ts");
    const { randomUUID } = await import("node:crypto");
    const project = randomUUID();
    for (const script of [
      "spend.sql",
      "delegation-budget.sql",
      "approved-plans.sql",
    ])
      await q(
        await readFile(
          new URL("../../../../lib/lukas-core/" + script, import.meta.url),
          "utf8",
        ),
      );
    Object.assign(process.env, {
      LUKAS_SPEND_ACCOUNT: "qa",
      LUKAS_GOAL_PLANNER: "reviewed",
      LUKAS_EXECUTION_PLAN: "active",
      LUKAS_SUBAGENT_RESERVE_MICROUSD: "40",
    });
    await q(
      "INSERT INTO lukas_spend_accounts(id,limit_microusd,active,expires_at) VALUES ('qa',10000,true,now()+interval '1 hour'); INSERT INTO lukas_spend_routes VALUES ('qa','local','fixture',10,10)",
    );
    await q(
      "INSERT INTO lukas_plan_projects(id,account_id,limit_microusd,expires_at,active) VALUES ($1,'qa',4000,now()+interval '1 hour',true)",
      [project],
    );
    await q(
      "INSERT INTO lukas_goals(id,title,description,erledigt_wenn,status,nachweis) SELECT i,'Goal '||i,'Read current inventory '||i,'Check both quantities',CASE WHEN i<3 THEN 'completed' ELSE 'active' END,'Approved evidence '||i FROM generate_series(1,3) i",
    );
    await q(
      "INSERT INTO lukas_plan_goals(project_id,goal_id,approved_title,approved_description,acceptance,benefit,urgency,depends_on,estimate_microusd,limit_microusd,active,accepted_evidence) SELECT $1,id,title,description,erledigt_wenn,3,4,CASE WHEN id=1 THEN '{}'::int[] ELSE ARRAY[id-1] END,10,2500,true,CASE WHEN id<3 THEN nachweis ELSE NULL END FROM lukas_goals",
      [project],
    );
    const goal = (await plannedBrief()).plan;
    const attemptCount = async () =>
      Number(
        (await q("SELECT count(*) FROM lukas_spend_attempts")).rows[0].count,
      );
    const { withDelegationHolds } =
      await import("@workspace/lukas-core/usage/delegation-budget");
    await check(
      "an explicit per-attempt limit cannot sidestep or expand the scoped child hold",
      async () => {
        const { reserveModelAttempt } =
          await import("@workspace/lukas-core/usage/reservation");
        const charge = (maximumMicros) =>
          reserveModelAttempt({ provider: "local", model: "fixture" }, 10, {
            account: "qa",
            maximumMicros,
          });
        const start = await attemptCount();
        await withinPlan(goal, () =>
          withDelegationHolds(1, (within) =>
            within(0, async () => {
              await assert.rejects(charge(5));
              const trials = await Promise.allSettled(
                Array.from({ length: 10 }, () => charge(25)),
              );
              assert.equal(
                trials.filter((r) => r.status === "fulfilled").length,
                4,
              );
              await assert.rejects(charge(1000));
            }),
          ),
        );
        assert.equal((await attemptCount()) - start, 4);
      },
    );
    await check(
      "an unplanned child still honors the lower of two independent limits",
      async () => {
        const { reserveModelAttempt } =
          await import("@workspace/lukas-core/usage/reservation");
        const charge = (maximumMicros) =>
          reserveModelAttempt({ provider: "local", model: "fixture" }, 10, {
            account: "qa",
            maximumMicros,
          });
        const start = await attemptCount();
        await withDelegationHolds(1, (within) =>
          within(0, async () => {
            await assert.rejects(charge(5));
            await charge(10);
            await charge(15);
            await charge(20);
            await charge(25);
            await assert.rejects(charge(500));
          }),
        );
        assert.equal((await attemptCount()) - start, 4);
        assert.equal(
          (await q("SELECT id FROM lukas_delegation_holds")).rowCount,
          0,
        );
        assert.equal(
          (
            await q(
              "SELECT reserved_microusd::int AS debit FROM lukas_spend_accounts",
            )
          ).rows[0].debit,
          80,
        );
      },
    );
  } finally {
    await pool.end();
  }
  assert.deepEqual(failures, [], "Nested model cost limits");
}
