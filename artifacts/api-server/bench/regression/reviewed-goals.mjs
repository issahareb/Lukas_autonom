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
    const call = (
      id,
      name = "web_search",
      params = { query: "category " + id },
    ) => ({ id: String(id), name, arguments: JSON.stringify(params) });
    const scope = "autonomie:" + goal.contractId;
    const scheduled = async (calls, exec, opts = {}) =>
      withinPlan(goal, () =>
        withWorkProgress(
          scope,
          "Look up current inventory and verify order quantities",
          async () => {
            await planWorkBatch(calls);
            return runTeamBatch(calls, exec, {
              successful: (r) => r.ok === true,
              skip: async (c, reason) => ({ ok: false, reason, id: c.id }),
              ...opts,
            });
          },
        ),
      );
    const attemptCount = async () =>
      Number(
        (await q("SELECT count(*) FROM lukas_spend_attempts")).rows[0].count,
      );
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    // Independent lease checks can finish in either order. Hold the first
    // pair until both readers are active, then complete 2 before 1. This
    // makes lost parallelism and results returned in completion order visible.
    const reverseReadPair = () => {
      const readers = new Map();
      return (id) => new Promise((resolve, reject) => {
        assert.ok(id === "1" || id === "2");
        assert.ok(!readers.has(id), "duplicate read");
        const timer = setTimeout(() => reject(Error("missing parallel read")), 5000);
        readers.set(id, () => {
          clearTimeout(timer);
          resolve();
        });
        if (readers.size === 2) queueMicrotask(() => {
          readers.get("2")();
          readers.get("1")();
        });
      });
    };

    await check(
      "an accepted pair cannot hide a cycle, cross-project or stale dependency",
      async () => {
        assert.equal(goal.goalId, 3);
        try {
          await q(
            "UPDATE lukas_plan_goals SET depends_on=ARRAY[2] WHERE goal_id=1",
          );
          assert.equal(await plannedBrief(), null);
          await q(
            "UPDATE lukas_plan_goals SET depends_on=ARRAY[4] WHERE goal_id=1",
          );
          assert.equal(await plannedBrief(), null);
          await q(
            "UPDATE lukas_plan_goals SET depends_on='{}',accepted_evidence='wrong' WHERE goal_id=1",
          );
          assert.equal(await plannedBrief(), null);
          assert.equal(await attemptCount(), 0);
        } finally {
          await q(
            "UPDATE lukas_plan_goals SET depends_on='{}',accepted_evidence='Approved evidence 1' WHERE goal_id=1",
          );
        }
      },
    );
    await check(
      "independent reads overlap in pairs and keep serial order, with exactly one writer at a time",
      async () => {
        const calls = [
          call(1),
          call(2),
          call(3),
          call(4, "update_goal", { id: 3 }),
          call(5, "email_send"),
          call(6),
        ];
        const run = async (concurrency) => {
          let live = 0,
            peak = 0,
            violations = 0,
            writing = false;
          const trace = [], completed = [];
          const rendezvous = reverseReadPair();
          const results = await scheduled(
            calls,
            async (c) => {
              const write = c.name !== "web_search";
              if (writing || (write && live)) violations++;
              if (write) writing = true;
              trace.push(c.id);
              live++;
              peak = Math.max(peak, live);
              if (concurrency > 1 && (c.id === "1" || c.id === "2")) await rendezvous(c.id);
              else await wait(3);
              completed.push(c.id);
              live--;
              if (write) writing = false;
              return { ok: true, id: c.id };
            },
            { concurrency },
          );
          assert.equal(violations, 0);
          const ids = calls.map((c) => c.id);
          assert.deepEqual(results.map((r) => r.id), ids);
          if (concurrency === 1) {
            assert.deepEqual(trace, ids);
            assert.deepEqual(completed, ids);
          } else {
            assert.deepEqual(trace.slice(0, 2).sort(), ["1", "2"]);
            assert.deepEqual(trace.slice(2), ids.slice(2));
            assert.deepEqual(completed, ["2", "1", ...ids.slice(2)]);
          }
          return { peak, results };
        };
        const a = await run(1),
          b = await run(8);
        assert.equal(a.peak, 1);
        assert.equal(b.peak, 2);
        assert.deepEqual(a.results, b.results);
        const steps = (
          await q(
            "SELECT schritte FROM lukas_arbeitsfortschritt WHERE scope=$1",
            [scope],
          )
        ).rows[0].schritte.slice(-calls.length);
        const plan = steps.map((s) => s.coordination);
        assert.ok(
          plan.every(
            (s) =>
              s &&
              s.inputTokenEstimate > 0 &&
              s.reason &&
              s.lock &&
              s.maxAgeMs >= 0,
          ),
        );
        assert.deepEqual(plan[3].requires, [0, 1, 2]);
        assert.deepEqual(plan[4].requires, [3]);
        assert.deepEqual(plan[5].requires, [4]);
        assert.ok(!JSON.stringify(plan).includes("category"));
        assert.equal(await attemptCount(), 0);
      },
    );
    await check(
      "a negative prerequisite blocks the writer while the other read survives",
      async () => {
        const events = [];
        const rendezvous = reverseReadPair();
        const results = await scheduled(
          [call(1), call(2), call(3, "email_send")],
          async (c) => {
            assert.equal(c.name, "web_search", "a blocked writer ran");
            await rendezvous(c.id);
            events.push(c.id);
            return { ok: c.id !== "1", id: c.id };
          },
          { concurrency: 2 },
        );
        assert.deepEqual(events, ["2", "1"]);
        assert.deepEqual(results.slice(0, 2), [{ ok: false, id: "1" }, { ok: true, id: "2" }]);
        assert.deepEqual(results[2], {
          id: "3",
          reason: "dependency",
          ok: false,
        });
      },
    );
    await check(
      "two references to the same resource never overlap, simple requests spend no helper tokens",
      async () => {
        let peak = 0,
          live = 0;
        const same = { url: "https://example.invalid/item" };
        await scheduled(
          [
            call(1, "fetch_url", same),
            call(2, "fetch_url", { ...same, max: 1 }),
          ],
          async () => {
            live++;
            peak = Math.max(peak, live);
            await wait(5);
            live--;
            return { ok: true };
          },
        );
        assert.equal(peak, 1);
        const before = await attemptCount();
        assert.equal(
          (await scheduled([call(3)], async () => ({ ok: true }))).length,
          1,
        );
        assert.equal(await attemptCount(), before);
        const step = (
          await q(
            "SELECT schritte FROM lukas_arbeitsfortschritt WHERE scope=$1",
            [scope],
          )
        ).rows[0].schritte.at(-1);
        assert.equal(step.coordination.mode, "single");
      },
    );
    await check(
      "duplicate call IDs, malformed execution switches and an abort cannot dispatch a writer",
      async () => {
        let calls = 0;
        const write = async () => {
          calls++;
          return { ok: true };
        };
        await assert.rejects(
          scheduled([call(1), call(1, "email_send")], write),
        );
        try {
          process.env.LUKAS_EXECUTION_PLAN = "typo";
          await assert.rejects(scheduled([call(2, "email_send")], write));
        } finally {
          process.env.LUKAS_EXECUTION_PLAN = "active";
        }
        await assert.rejects(
          scheduled([call(3, "email_send")], write, {
            signal: AbortSignal.abort(),
          }),
        );
        assert.equal(calls, 0);
      },
    );
    await check(
      "the observer predicts the schedule without adding any work",
      async () => {
        process.env.LUKAS_EXECUTION_PLAN = "observe";
        try {
          const input = [call(1), call(2), call(3)];
          const trace = [];
          await scheduled(input, async (c) => {
            trace.push(c.id);
            return { ok: true };
          });
          assert.deepEqual(trace, ["1", "2", "3"]);
          const step = (
            await q(
              "SELECT schritte FROM lukas_arbeitsfortschritt WHERE scope=$1",
              [scope],
            )
          ).rows[0].schritte.at(-1);
          assert.equal(step.coordination.mode, "parallel");
          assert.equal(step.coordination.observed, true);
          assert.equal(await attemptCount(), 0);
        } finally {
          process.env.LUKAS_EXECUTION_PLAN = "active";
        }
      },
    );
  } finally {
    await pool.end();
  }
  assert.deepEqual(failures, [], "Reviewed goal execution");
}
