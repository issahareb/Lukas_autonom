// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { AsyncLocalStorage } from "node:async_hooks";

if (process.argv[2] !== "--test") {
  assert.ok(process.env.ADMIN_DATABASE_URL);
  const admin = new pg.Client({
    connectionString: process.env.ADMIN_DATABASE_URL,
  });
  const name = "planner_check_" + randomUUID().replaceAll("-", "");
  const test = new URL(process.env.ADMIN_DATABASE_URL);
  test.pathname = "/" + name;
  await admin.connect();
  await admin.query("CREATE DATABASE " + name);
  try {
    const env = {
      PATH: process.env.PATH,
      DATABASE_URL: test.href,
      NODE_ENV: "production",
      LUKAS_SPEND_ACCOUNT: "qa",
      LUKAS_SUBAGENT_RESERVE_MICROUSD: "30",
    };
    for (const args of [
      ["lib/db/deploy.mjs"],
      ["--import", "tsx", fileURLToPath(import.meta.url), "--test"],
    ]) {
      const child = spawnSync(process.execPath, args, {
        env,
        timeout: 60000,
        encoding: "utf8",
      });
      assert.ifError(child.error);
      assert.equal(
        child.status,
        0,
        (child.stderr ?? "").replaceAll(test.href, "[db]").slice(-1600),
      );
    }
    console.log(
      "PASS reviewed goal selection beyond latest eight, cost and dependency checks, 48-way budget race, project and helper accounting",
    );
  } finally {
    await admin.query("DROP DATABASE " + name + " WITH (FORCE)");
    await admin.end();
  }
} else {
  assert.match(
    new URL(process.env.DATABASE_URL).pathname,
    /^\/planner_check_[a-f0-9]{32}$/,
  );
  const { pool } = await import("@workspace/db");
  const { withinPlan, currentPlan } =
    await import("@workspace/lukas-core/verbrauch/goal-budget");
  const { withDelegationHolds } =
    await import("@workspace/lukas-core/verbrauch/delegation-budget");
  const { reserveModelAttempt } =
    await import("@workspace/lukas-core/verbrauch/reservierung");
  const { plannedMode, plannedBrief } =
    await import("../src/lib/goal-planner.ts");
  const q = (sql, args) => pool.query(sql, args);
  const route = {
    provider: "local",
    model: "fixture",
    profile: "general",
    reason: "test",
  };
  const charge = () => reserveModelAttempt(route, 10);
  const project = randomUUID();
  const totals = async () =>
    (
      await q(
        "SELECT reserved_microusd::int AS account, (SELECT reserved_microusd::int FROM lukas_plan_projects WHERE id=$1) AS project, (SELECT sum(reserved_microusd)::int FROM lukas_plan_goals) AS tasks, (SELECT count(*)::int FROM lukas_spend_attempts WHERE goal_contract_id IS NOT NULL) AS attempts FROM lukas_spend_accounts WHERE id='qa'",
        [project],
      )
    ).rows[0];
  const expect = async (x) =>
    assert.deepEqual(await totals(), {
      account: x,
      project: x,
      tasks: x,
      attempts: x / 10,
    });
  try {
    assert.equal(plannedMode(), false);
    process.env.LUKAS_GOAL_PLANNER = "typo";
    assert.throws(plannedMode, /Zielplaner/);
    process.env.LUKAS_GOAL_PLANNER = "reviewed";
    assert.equal(plannedMode(), true);
    await assert.rejects(plannedBrief(), { code: "42P01" });
    for (const file of [
      "spend.sql",
      "delegation-budget.sql",
      "approved-plans.sql",
    ])
      await q(
        await readFile(
          new URL("../../../lib/lukas-core/" + file, import.meta.url),
          "utf8",
        ),
      );
    await q(
      "INSERT INTO lukas_spend_accounts(id,limit_microusd,active,expires_at) VALUES ('qa',1000,true,now()+interval '1 hour'); INSERT INTO lukas_spend_routes VALUES ('qa','local','fixture',10,10)",
    );
    await q(
      "INSERT INTO lukas_plan_projects(id,account_id,limit_microusd,expires_at,active) VALUES ($1,'qa',80,now()+interval '1 hour',true)",
      [project],
    );
    await q(
      "INSERT INTO lukas_goals(id,title,description,erledigt_wenn,updated_at) SELECT i,'G'||i,'D'||i,'E'||i,now() - (30-i)*interval '1 day' FROM generate_series(1,16) i",
    );
    assert.equal(await plannedBrief(), null);
    // The highest value goal is deliberately the oldest. Remaining tasks
    // are eligible only after a real operator-supplied acceptance.
    await q(
      "INSERT INTO lukas_plan_goals(project_id,goal_id,approved_title,approved_description,acceptance,benefit,urgency,depends_on,estimate_microusd,limit_microusd,active) SELECT $1,id,title,description,erledigt_wenn,CASE WHEN id=1 THEN 5 ELSE 3 END,CASE WHEN id=1 THEN 5 ELSE 4 END,CASE WHEN id<3 THEN '{}'::int[] ELSE ARRAY[2] END,10,50,true FROM lukas_goals",
      [project],
    );
    const one = await plannedBrief();
    assert.equal(one.plan.goalId, 1);
    assert.ok(one.text.includes("E1") && !one.text.includes("D2"));
    await q("UPDATE lukas_plan_goals SET estimate_microusd=50 WHERE goal_id=1");
    assert.equal((await plannedBrief()).plan.goalId, 2);
    await q("UPDATE lukas_plan_goals SET estimate_microusd=10 WHERE goal_id=1");
    await q("UPDATE lukas_goals SET erledigt_wenn='changed' WHERE id=1");
    assert.equal((await plannedBrief()).plan.goalId, 2);
    await assert.rejects(withinPlan(one.plan, charge), /Task budget/);
    await expect(0);
    await q("UPDATE lukas_goals SET erledigt_wenn='E1' WHERE id=1");
    let late;
    await withinPlan(one.plan, async () => {
      assert.equal(currentPlan().goalId, 1);
      late = AsyncLocalStorage.bind(charge);
      await assert.rejects(withinPlan(one.plan, charge), /Zielzuordnung/);
      const results = await Promise.allSettled(
        Array.from({ length: 48 }, charge),
      );
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 5);
      assert.ok(
        results
          .filter((r) => r.status === "rejected")
          .every((r) => /Task budget/.test(r.reason.message)),
      );
    });
    await assert.rejects(late(), /Projektbudget/);
    await expect(50);
    const two = await plannedBrief();
    assert.equal(two.plan.goalId, 2);
    await q(
      "UPDATE lukas_goals SET status='completed', nachweis='evidence for the reviewer' WHERE id=2",
    );
    assert.equal(await plannedBrief(), null);
    await q(
      "UPDATE lukas_plan_goals SET accepted_evidence='other evidence' WHERE goal_id=2",
    );
    assert.equal(await plannedBrief(), null);
    await q(
      "UPDATE lukas_plan_goals SET accepted_evidence='evidence for the reviewer' WHERE goal_id=2",
    );
    const three = await plannedBrief();
    assert.equal(three.plan.goalId, 3);
    await q(
      "UPDATE lukas_plan_goals SET depends_on=ARRAY[4] WHERE goal_id=3; UPDATE lukas_plan_goals SET depends_on=ARRAY[3] WHERE goal_id=4",
    );
    assert.equal((await plannedBrief()).plan.goalId, 5);
    const five = await plannedBrief();
    await q("UPDATE lukas_plan_projects SET active=false");
    await assert.rejects(withinPlan(five.plan, charge), /Project budget/);
    await expect(50);
    await q("UPDATE lukas_plan_projects SET active=true");
    await withinPlan(five.plan, () =>
      withDelegationHolds(1, (within) => within(0, charge)),
    );
    await expect(60);
    let attempted = false;
    await assert.rejects(
      withinPlan(five.plan, () =>
        withDelegationHolds(1, async () => {
          attempted = true;
        }),
      ),
      /Gesamtbudget/,
    );
    assert.equal(attempted, false);
    await expect(60);
    await withinPlan(five.plan, charge);
    await withinPlan(five.plan, charge);
    await assert.rejects(withinPlan(five.plan, charge), /Project budget/);
    await expect(80);
    assert.equal(await plannedBrief(), null);
    // Outside planned work, existing accounts still use ordinary debits.
    await charge();
    assert.deepEqual(await totals(), {
      account: 90,
      project: 80,
      tasks: 80,
      attempts: 8,
    });
  } finally {
    await pool.end();
  }
}
