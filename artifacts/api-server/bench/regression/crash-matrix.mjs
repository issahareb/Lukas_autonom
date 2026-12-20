// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Real isolated PostgreSQL, actual process death, synthetic external effects.
// The supervisor is also the second worker. No live connector or model is used.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { withPostgres, runInFixture, privateUrl } from "./postgres.mjs";
import { isolate } from "./local-only.mjs";

const file = fileURLToPath(import.meta.url);
const [mode, service, cut, sequence] = process.argv.slice(2);
const points = {
  personal: [
    "planned",
    "started",
    "reserved",
    "handed",
    "outbox",
    "effect",
    "ack",
    "closed",
    "checkpoint",
    "answered",
  ],
  enterprise: [
    "proposed",
    "review",
    "authorized",
    "reserved",
    "precommit",
    "handed",
    "effect",
    "response",
    "closing",
    "closed",
    "answered",
  ],
};
const success = "erfolgreich",
  unknown = "unklar",
  failed = "fehlgeschlagen",
  pending = "vorgeschlagen";
const oracle = {
  personal: [
    null,
    null,
    failed,
    unknown,
    unknown,
    unknown,
    success,
    success,
    success,
    success,
  ],
  enterprise: [
    pending,
    pending,
    pending,
    failed,
    failed,
    unknown,
    unknown,
    unknown,
    unknown,
    success,
    success,
  ],
};
const variants = ["cold", "overlap", "racing", "overlap+racing", "repeated"];
if (!mode || mode === "--smoke") {
  await withPostgres(async (_db, url) => {
    const log = runInFixture(
      url,
      [
        "--import",
        "tsx",
        file,
        "supervisor",
        mode === "--smoke" ? "smoke" : "full",
      ],
      { timeout: 600_000 },
    );
    console.log(log.trim());
  });
} else {
  const url = privateUrl(process.env.DATABASE_URL).href;
  isolate();
  Object.assign(process.env, {
    DATABASE_URL: url,
    NODE_ENV: "production",
    DATABASE_POOL_MAX: "8",
  });
  const { pool } = await import("@workspace/db");
  const personal = await import("../../src/lib/action-ledger.ts");
  const core = {
    ...(await import("@workspace/lukas-core/agent/action-ledger")),
    ...(await import("@workspace/lukas-core/agent/action-lease")),
  };
  const { createActions, schema } =
    await import("../../../../services/enterprise/actions.mjs");
  const user = { role: "owner", id: "owner" };
  const config = {
    ENTERPRISE_CLICKUP_LIST_IDS: "111",
    ENTERPRISE_CLICKUP_TOKEN: "fixture",
  };
  const q = (sql, args) => pool.query(sql, args);
  const connect = () => pool.connect();
  const instance = createActions({
    q,
    connect,
    core,
    fetcher: async () => {
      throw Error("Unexpected submission");
    },
  });
  const sweep = async () => [
    await personal.markiereVerwaisteAktionen(),
    await instance.orphaned(),
  ];
  const pause = async (name) => {
    if (name !== cut) return;
    process.stdout.write("BARRIER " + name + "\n");
    // Never return to the dispatch path. The parent kills this process.
    await new Promise(() => {
      setTimeout(() => process.exit(92), 20_000);
    });
  };
  const submit = async () => {
    await q("INSERT INTO fixture_effects(sequence) VALUES($1)", [sequence]);
    await pause("effect");
  };

  async function personalRequest() {
    const work = await import("../../src/lib/work-progress.ts");
    const { nurEinmal: onlyOnce, fingerabdruck: key } =
      await import("../../src/lib/send-guard.ts");
    const input = {
      subject: "Case " + sequence,
      to: "customer@example.invalid",
      body: "Confirmation",
    };
    const call = {
      name: "email_send",
      id: "work-" + sequence,
      arguments: JSON.stringify(input),
    };
    const scope = "conversation:" + sequence;
    await work.withWorkProgress(
      scope,
      "Process a customer request",
      async () => {
        await work.planWorkBatch([call]);
        await pause("planned");
        const step = await work.startWorkStep(call);
        await pause("started");
        const result = await personal.mitAktionsbuch(
          call.name,
          input,
          Number(sequence),
          async (ref) => {
            await pause("handed");
            const delivery = await onlyOnce(
              "email",
              key(input.to, input.subject, input.body),
              async () => {
                await pause("outbox");
                await submit();
                return (
                  "E-Mail vom Mailserver akzeptiert. An: " +
                  input.to +
                  " | Betreff: " +
                  input.subject +
                  " | Message-ID: fixture-" +
                  sequence
                );
              },
              ref.actionId,
            );
            assert.equal(delivery.wiederholung, false);
            await pause("ack");
            return delivery.ergebnis;
          },
          undefined,
          undefined,
          {
            ...step,
            async link(ref) {
              await step.link(ref);
              await pause("reserved");
            },
          },
        );
        await pause("closed");
        await work.finishWorkStep(call, result);
        await pause("checkpoint");
      },
    );
    await pause("answered");
  }

  async function enterpriseRequest() {
    const actions = createActions({
      async connect() {
        const client = await connect();
        if (cut !== "precommit") return client;
        // Hold the real database transaction after the write but before
        // COMMIT. A killed client must roll back this handoff marker.
        return new Proxy(client, {
          get(target, key) {
            if (key === "query") return async (sql, ...args) => {
              const result = await target.query(sql, ...args);
              if (typeof sql === "string" && sql.includes("SET dispatch_phase='handed_off'")) {
                assert.equal(result.rowCount, 1);
                await pause("precommit");
              }
              return result;
            };
            const value=Reflect.get(target,key);
            return typeof value === "function" ? value.bind(target) : value;
          },
        });
      },
      core,
      q: async (sql, args) => {
        if (sql.includes("SET status=$2, result=")) await pause("closing");
        const result = await q(sql, args);
        if (sql.includes("SET status=$2, result=")) await pause("closed");
        return result;
      },
      fetcher: async () => {
        await pause("handed");
        await submit();
        return {
          ok: true,
          status: 200,
          async json() {
            await pause("response");
            return { id: "fixture-" + sequence };
          },
        };
      },
    });
    const row = await actions.propose(
      user,
      "project",
      "clickup_task",
      { list_id: "111", name: "Case " + sequence },
      config,
    );
    await pause("proposed");
    await actions.decide(user, row.id, true, {
      allowed: () => true,
      config: async () => {
        await pause("review");
        return config;
      },
      authorize: async (client) => {
        const current = (await client.query(
          "SELECT status,dispatch_phase FROM enterprise_actions WHERE id=$1", [row.id],
        )).rows[0];
        if (current.status === pending) await pause("authorized");
        else {
          assert.equal(current.status, "reserviert");
          assert.equal(current.dispatch_phase, "reserved");
          await pause("reserved");
        }
        return true;
      },
    });
    await pause("answered");
  }

  async function crash(task, at, id, variant) {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", file, "worker", task, at, String(id)],
      {
        cwd: fileURLToPath(new URL("../../../../", import.meta.url)),
        env: {
          PATH: process.env.PATH,
          TMPDIR: process.env.TMPDIR,
          DATABASE_URL: url,
          TSX_DISABLE_CACHE: "1",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const done = once(child, "exit");
    const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
    let stopped = false,
      errors = "";
    child.stderr.on("data", (chunk) => {
      errors = (errors + chunk).slice(-600);
    });
    try {
      for await (const line of createInterface({ input: child.stdout })) {
        if (line !== "BARRIER " + at) continue;
        if (variant.includes("overlap"))
          assert.deepEqual(await sweep(), [0, 0], "A live worker was claimed");
        stopped = child.kill("SIGKILL");
        break;
      }
    } finally {
      clearTimeout(timer);
      if (!stopped) child.kill("SIGKILL");
      const exit = await done;
      assert.deepEqual(
        exit,
        [null, "SIGKILL"],
        errors.replaceAll(url, "[fixture]"),
      );
      assert.ok(stopped, "Missing barrier " + task + " " + at);
    }
  }

  const leaseOwner = async (task, id) => {
    const { rows } = await q(
      task === "personal"
        ? "SELECT prozess AS owner FROM lukas_aktionen WHERE unterhaltung=$1"
        : "SELECT process AS owner FROM enterprise_actions WHERE payload->>'name'=$1",
      [task === "personal" ? id : "Case " + id],
    );
    return rows[0]?.owner;
  };

  // Wait for this specific session to disconnect, never for a desired status
  // or notification count. A leaked lock fails the test within five seconds.
  async function awaitLeaseEnd(owner) {
    if (!owner) return;
    assert.match(owner, /^v2:/);
    const c = await connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL statement_timeout = '5s'");
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 73))", [owner]);
      await c.query("COMMIT");
    } finally {
      c.release(true);
    }
  }

  // A killed client and its PostgreSQL backend exit independently. Reproduce
  // a backend that is still cleaning up on the first post-exit query.
  async function delayedBackend(owner, at, variant) {
    if (at !== "handed" || variant !== "overlap+racing") return;
    const c = await connect();
    try {
      await c.query("BEGIN");
      assert.match(owner, /^v2:/);
      await c.query("SET LOCAL statement_timeout = '5s'");
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 73))", [owner]);
      assert.deepEqual(await sweep(), [0,0], "Claimed before the lease ended");
      // Delay release in the test backend only. Synchronize by lock, not by time.
      return { done: c.query("SELECT pg_sleep(0.20)").then(()=>c.query("COMMIT")).finally(()=>c.release(true)) };
    } catch (e) {
      c.release(true);
      throw e;
    }
  }

  async function supervise() {
    await q(
      "CREATE TABLE enterprise_users(id text PRIMARY KEY); INSERT INTO enterprise_users VALUES('owner')",
    );
    await q(schema);
    // Deliberately allow duplicate inserts. The simulated target is not idempotent.
    await q("CREATE TABLE fixture_effects(sequence int)");
    let id = 0,
      unresolved = 0,
      confirmed = 0;
    for (const variant of service === "smoke" ? ["overlap+racing"] : variants) {
      for (const [task, stages] of Object.entries(points)) {
        for (const [index, at] of stages.entries()) {
          const label = task + " " + at + " " + variant;
          const before = (
            await q("SELECT count(*)::int AS n FROM lukas_meldungen")
          ).rows[0].n;
          id++;
          await q(
            "INSERT INTO lukas_conversations(id,title) VALUES($1,'recovery')",
            [id],
          );
          await crash(task, at, id, variant);
          const owner = await leaseOwner(task, id);
          const delay = await delayedBackend(owner, at, variant);
          await Promise.all([awaitLeaseEnd(owner), delay?.done]);
          const sweeps = variant.includes("racing")
            ? await Promise.all([sweep(), sweep()])
            : [await sweep()];
          for (let j = 0; j < (variant === "repeated" ? 4 : 1); j++)
            assert.deepEqual(await sweep(), [0, 0], label);
          const isPersonal = task === "personal";
          const expected = oracle[task][index];
          const sql = isPersonal
            ? "SELECT status FROM lukas_aktionen WHERE unterhaltung=$1"
            : "SELECT status,receipt,decided_by FROM enterprise_actions WHERE payload->>'name'=$1";
          const found = (await q(sql, [isPersonal ? id : "Case " + id])).rows;
          assert.equal(found.length, expected === null ? 0 : 1, label);
          assert.equal(found[0]?.status ?? null, expected, label);
          const effects = (
            await q("SELECT * FROM fixture_effects WHERE sequence=$1", [id])
          ).rowCount;
          assert.equal(effects, index >= stages.indexOf("effect") ? 1 : 0, label);
          if (expected === success) {
            assert.equal(effects, 1, label);
            confirmed++;
          }
          if (expected === unknown) unresolved++;
          const alerts =
            (await q("SELECT count(*)::int AS n FROM lukas_meldungen")).rows[0]
              .n - before;
          assert.equal(
            alerts,
            Number(isPersonal && expected === unknown),
            label,
          );
          assert.equal(
            sweeps.flat().reduce((a, b) => a + b, 0),
            Number(
              expected === unknown || (!isPersonal && expected === failed),
            ),
            label,
          );
          if (!isPersonal) {
            assert.equal(
              found[0].decided_by,
              expected === pending ? null : user.id,
              label,
            );
            assert.equal(
              found[0].receipt?.reference ?? null,
              expected === success ? "fixture-" + id : null,
              label,
            );
          }
        }
      }
      console.log("PASS", variant, id, "cumulative process exits");
    }
    assert.equal(id, service === "smoke" ? 21 : 105);
    console.log(
      JSON.stringify({
        processExits: id,
        confirmed,
        unresolved,
        duplicateEffects: 0,
        falseSuccess: 0,
      }),
    );
  }
  try {
    if (mode === "supervisor") await supervise();
    else {
      await (service === "personal" ? personalRequest() : enterpriseRequest());
      throw Error("Crash point not reached: " + cut);
    }
  } finally {
    await pool.end();
  }
}
