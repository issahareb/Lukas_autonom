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

    const { executeLukasTool } = await import("../../src/lib/lukas-tools.ts");
    const { startWorkStep, finishWorkStep } =
      await import("../../src/lib/work-progress.ts");
    const { ladeWissen: preload } = await import("../../src/lib/profile.ts");
    const { withDelegationHolds } =
      await import("@workspace/lukas-core/usage/delegation-budget");
    const { setzeNotstoppZustand: stop } =
      await import("../../src/lib/emergency-stop-state.ts");
    const read = (id) => call(id, "firmenwissen_lesen", { id });
    const write = call(90, "email_send", { to: "fixture@example.invalid" });
    await q(
      "INSERT INTO lukas_firmenwissen(id,titel,inhalt,oeffentlich) VALUES (10,'Kitchen','Stock 3',false),(11,'Shipping','Friday',false)",
    );
    await preload();
    let sends = 0;
    const runRead = async (c, lease) => {
      if (c.name === "email_send") {
        sends++;
        return { ok: true, id: c.id };
      }
      const step = await startWorkStep(c);
      const text = await executeLukasTool(c.name, JSON.parse(c.arguments), {
        lease,
        signal: lease?.signal,
        workStep: step,
        progressKey: scope,
      });
      await finishWorkStep(c, text);
      return { ok: true, id: c.id, text };
    };
    await check(
      "an inventory change refreshes only the affected read and freezes its proposed effect",
      async () => {
        const count = [0, 0];
        const result = await scheduled(
          [read(10), read(11), write],
          async (c, lease) => {
            const value = await runRead(c, lease);
            if (c.id === "10") count[0]++;
            if (c.id === "11") {
              count[1]++;
              await q(
                "UPDATE lukas_firmenwissen SET inhalt='Stock 4' WHERE id=10",
              );
            }
            return value;
          },
        );
        assert.deepEqual(count, [2, 1]);
        assert.match(result[0].text, /Stock 4/);
        assert.match(result[1].text, /Friday/);
        assert.equal(result[2].ok, false);
        assert.equal(sends, 0);
        const journal = (
          await q(
            "SELECT schritte FROM lukas_arbeitsfortschritt WHERE scope=$1",
            [scope],
          )
        ).rows[0].schritte.slice(-3);
        assert.equal(journal[0].coordination.refreshes, 1);
        assert.ok(
          journal[0].coordination.leaseId && journal[0].coordination.revision,
        );
        assert.ok(!JSON.stringify(journal).includes("Stock 3"));
      },
    );
    await check(
      "changes outside the read set do not repeat or suppress an authorized operation",
      async () => {
        sends = 0;
        const result = await scheduled([read(11), write], async (c, lease) => {
          const item = await runRead(c, lease);
          if (c.id === "11")
            await q(
              "UPDATE lukas_firmenwissen SET inhalt='Stock 5' WHERE id=10",
            );
          return item;
        });
        assert.equal(result[1].ok, true);
        assert.equal(sends, 1);
      },
    );
    await check(
      "a changed or withdrawn parent cannot publish a late read or call a writer",
      async () => {
        for (const [table, change, restore] of [
          [
            "lukas_plan_goals",
            "active=false WHERE goal_id=3",
            "active=true WHERE goal_id=3",
          ],
          ["lukas_plan_projects", "active=false", "active=true"],
          [
            "lukas_spend_accounts",
            "expires_at=now()",
            "expires_at=now()+interval '1 hour'",
          ],
          [
            "lukas_goals",
            "progress='New order' WHERE id=3",
            "progress=DEFAULT WHERE id=3",
          ],
          [
            "lukas_plan_goals",
            "accepted_evidence=null WHERE goal_id=1",
            "accepted_evidence='Approved evidence 1' WHERE goal_id=1",
          ],
        ]) {
          let effects = 0,
            reads = 0;
          try {
            await assert.rejects(
              scheduled([call(1), write], async (c) => {
                if (c.id === "1") {
                  reads++;
                  await q("UPDATE " + table + " SET " + change);
                } else effects++;
                return { ok: true, text: "Not for release" };
              }),
              /revision|lease|approval|cancel|aborted/i,
            );
            assert.equal(effects, 0);
            assert.equal(reads, 1);
          } finally {
            await q("UPDATE " + table + " SET " + restore);
          }
        }
      },
    );
    await check(
      "cancelled and settled branches lose authority immediately and drain pending reads",
      async () => {
        const cancel = new AbortController();
        let active = 0,
          late;
        await assert.rejects(
          scheduled(
            [call(8), call(9), write],
            async (c, lease) => {
              active++;
              try {
                if (c.id === "8") {
                  late = lease;
                  await wait(22);
                }
                if (c.id === "9") {
                  await wait(8);
                  cancel.abort();
                }
                return { ok: true };
              } finally {
                active--;
              }
            },
            { signal: cancel.signal },
          ),
          { name: "AbortError" },
        );
        assert.equal(active, 0);
        assert.ok(late?.signal.aborted);
        await assert.rejects(late.check());
        let done;
        await scheduled([call(12)], async (_, lease) => {
          done = lease;
          return { ok: true };
        });
        await assert.rejects(done.check());
      },
    );
    await check(
      "a deleted or repeatedly changing source never enters a retry loop",
      async () => {
        for (const remove of [false, true]) {
          let reads = 0,
            writes = 0;
          await assert.rejects(
            scheduled([read(10), write], async (c, lease) => {
              if (c.name === "email_send") {
                writes++;
                return { ok: true };
              }
              reads++;
              const item = await runRead(c, lease);
              await q(
                remove
                  ? "DELETE FROM lukas_firmenwissen WHERE id=10"
                  : "UPDATE lukas_firmenwissen SET inhalt=inhalt||'x' WHERE id=10",
              );
              return item;
            }),
            /revision|lease|refresh/i,
          );
          assert.equal(reads, 2);
          assert.equal(writes, 0);
        }
      },
    );
    await check(
      "a source change between rounds prevents a later effect in the same parent",
      async () => {
        let writes = 0;
        await withinPlan(goal, () =>
          withWorkProgress(scope, "Keep the stock current", async () => {
            for (const c of [read(11), write]) {
              await planWorkBatch([c]);
              const batch = () =>
                runTeamBatch(
                  [c],
                  async (c, lease) => {
                    if (c.name === "email_send") writes++;
                    return runRead(c, lease);
                  },
                  {
                    successful: (r) => r.ok,
                    skip: async () => ({ ok: false }),
                  },
                );
              if (c.name === "email_send")
                await assert.rejects(batch(), /revision/i);
              else {
                await batch();
                await q(
                  "UPDATE lukas_firmenwissen SET inhalt='Saturday' WHERE id=11",
                );
              }
            }
          }),
        );
        assert.equal(writes, 0);
      },
    );
    await check(
      "an emergency stop prevents a newly scheduled write",
      async () => {
        let invoked = false;
        stop(true, "Fixture");
        try {
          await assert.rejects(
            scheduled([write], async () => {
              invoked = true;
              return { ok: true };
            }),
          );
          assert.equal(invoked, false);
        } finally {
          stop(false, "");
        }
      },
    );
    await check(
      "parent budget holds cannot be used to nest an agent or install a second review",
      async () => {
        let attempts = 0;
        const inspector = (i) =>
          call(i, "ask_subagent", {
            agent: "ideenpruefer",
            auftrag: "Inspect",
          });
        await assert.rejects(
          withDelegationHolds(1, (within) =>
            within(0, () =>
              scheduled([inspector(1)], async () => {
                attempts++;
                return { ok: true };
              }),
            ),
          ),
        );
        assert.equal(attempts, 0);
        const batch = async (i) => {
          const c = inspector(i);
          await planWorkBatch([c]);
          return runTeamBatch(
            [c],
            async () => {
              attempts++;
              return { ok: true };
            },
            { successful: (r) => r.ok, skip: async () => ({ ok: false }) },
          );
        };
        await withinPlan(goal, () =>
          withWorkProgress(scope, "Check evidence", async () => {
            await batch(15);
            await batch(16);
          }),
        );
        assert.equal(attempts, 1);
        assert.equal(await attemptCount(), 0);
        assert.equal(
          (await q("SELECT id FROM lukas_delegation_holds")).rowCount,
          0,
        );
      },
    );
  } finally {
    await pool.end();
  }
  assert.deepEqual(failures, [], "Reviewed goal leases");
}
