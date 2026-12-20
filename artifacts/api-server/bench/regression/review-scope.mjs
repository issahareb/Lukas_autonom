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
      "INSERT INTO lukas_spend_accounts(id,limit_microusd,active,expires_at) VALUES ('qa',10000,true,now()+interval '1 hour'); INSERT INTO lukas_spend_routes VALUES ('qa','local','fixture',1000,10)",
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

    const base = "http://127.0.0.1:7777/v1";
    Object.assign(process.env, {
      LUKAS_SUPERVISION: "true",
      LUKAS_BACKGROUND_PAUSED: "false",
      LUKAS_REVIEW_MODELS: "local:fixture",
      LUKAS_LOCAL_BASE_URL: base,
      LUKAS_LOCAL_BILLABLE: "true",
    });
    let requests = 0,
      unexpected = 0,
      onSend;
    global.fetch = async (target, init) => {
      requests++;
      const body = JSON.parse(init.body);
      if (
        String(target) !== base + "/chat/completions" ||
        body.tools?.length ||
        body.model !== "fixture"
      )
        unexpected++;
      await onSend?.();
      return Response.json({
        model: body.model,
        choices: [
          {
            finish_reason: "stop",
            message: {
              role: "assistant",
              content: JSON.stringify({
                pass: true,
                reason: "ok",
                routine: ["sources", "outcome"],
              }),
            },
          },
        ],
        usage: { prompt_tokens: 28, completion_tokens: 10 },
      });
    };
    const { submitReview, processReview, initReviews } =
      await import("../../src/lib/autonomy-review.ts");
    await Promise.all([initReviews(), initReviews()]);
    const evidence = '[{"tool":"github_read_path","ok":true}]';
    const submit = async (proof = evidence, plan = goal) => {
      const id = (
        await q(
          "INSERT INTO lukas_episodes(kind) VALUES ('autonomer_lauf') RETURNING id",
        )
      ).rows[0].id;
      await submitReview(
        id,
        "Read current inventory 3",
        "Stock 3",
        ["local:solver"],
        proof,
        plan,
      );
      return id;
    };
    const count = async (id) =>
      (await q("SELECT 1 FROM lukas_review_log WHERE job=$1", [String(id)]))
        .rowCount;
    await check(
      "an asynchronous review is charged exactly once to the task, project and account",
      async () => {
        const id = await submit();
        await Promise.all([processReview(), processReview()]);
        assert.equal(requests, 1);
        assert.equal(await count(id), 1);
        assert.equal(unexpected, 0);
        const balance = (
          await q(
            "SELECT g.reserved_microusd::int AS task,p.reserved_microusd::int AS project,a.reserved_microusd::int AS account FROM lukas_plan_goals g JOIN lukas_plan_projects p ON p.id=g.project_id JOIN lukas_spend_accounts a ON a.id=p.account_id WHERE g.id=$1",
            [goal.contractId],
          )
        ).rows[0];
        assert.deepEqual(balance, { task: 10, project: 10, account: 10 });
      },
    );
    await check(
      "a changed or withdrawn parent loses the queued review without charging",
      async () => {
        const previous = requests;
        const id = await submit();
        try {
          await q("UPDATE lukas_plan_goals SET active=false WHERE goal_id=3");
          await processReview();
          assert.equal(requests, previous);
          assert.equal(await count(id), 0);
        } finally {
          await q("UPDATE lukas_plan_goals SET active=true WHERE goal_id=3");
        }
      },
    );
    await check(
      "a late verdict cannot teach a procedure after the parent changed",
      async () => {
        const id = await submit();
        onSend = () =>
          q("UPDATE lukas_goals SET progress='New order' WHERE id=3");
        const previous = requests;
        try {
          await processReview();
          assert.equal(requests, previous + 1);
          assert.equal(await count(id), 0);
          const row = (
            await q("SELECT summary FROM lukas_episodes WHERE id=$1", [id])
          ).rows[0];
          assert.notEqual(row.summary, "Stock 3");
        } finally {
          onSend = undefined;
          await q("UPDATE lukas_goals SET progress=DEFAULT WHERE id=3");
        }
      },
    );
    await check(
      "ambiguous steps, unknown fields, credentials and missing scopes cannot start a reviewer",
      async () => {
        const previous = requests;
        for (const [proof, scope] of [
          ['[{"tool":"x","ok":false,"ok":true}]', goal],
          ['[{"tool":"x","ok":true,"secret":"value"}]', goal],
          ['[{"tool":"password=12345678","ok":true}]', goal],
          ["[", goal],
          [evidence, null],
        ]) {
          let id;
          try {
            id = await submit(proof, scope);
          } catch {
            continue;
          }
          await processReview();
          assert.equal(await count(id), 0);
        }
        assert.equal(requests, previous);
      },
    );
  } finally {
    await pool.end();
  }
  assert.deepEqual(failures, [], "Review lease and charges");
}
