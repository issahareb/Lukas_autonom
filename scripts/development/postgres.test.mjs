// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { test, after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { unzipSync } from "fflate";
import pg from "pg";
import { JobStore } from "../../lib/lukas-core/src/development/store.ts";
import { DevelopmentWorker } from "../../lib/lukas-core/src/development/worker.ts";
import { DevelopmentService } from "../../lib/lukas-core/src/development/service.ts";
import { policy, sample, sampleImage } from "./fixture.mjs";

const url = new URL(process.env.DATABASE_URL);
assert(
  ["postgres:", "postgresql:"].includes(url.protocol) && url.hostname === "127.0.0.1" && !url.search && !url.hash,
  "Only disposable loopback PostgreSQL is supported",
);
const schema = "lab_test_" + randomUUID().replaceAll("-", "");
const admin = new pg.Client({ connectionString: url.href });
const pool = new pg.Pool({ connectionString: url.href, options: "-c search_path=" + schema });
const q = (sql, args) => pool.query(sql, args);
const owner = "owner";
const input = () => ({
  requestId: randomUUID(),
  model: "local:fixture",
  maxMicros: 90_000,
  brief: "Coffee shop",
  check: "Morning blend",
});
const key = (id, action = "") => "/" + id + (action ? "/" + action : "");
const verdict = { passed: true, screenshots: ["Zm9v", "YmFy", "Zm9v", "YmFy"] };
function lab(overrides = {}) {
  const calls = [];
  const access = {
    allowed: async (uid) => uid === owner || uid === "colleague",
    beforeAttempt: async () => async (ok) => {
      calls.push(ok ? "charged" : "aborted");
    },
    ...overrides.access,
  };
  const draft =
    overrides.draft ||
    (async (_a, _f, _s, ceiling, measured) => {
      assert.equal(ceiling, 10_000);
      measured({ input: 120, output: 64 });
      return JSON.stringify(sample);
    });
  const provider = {
    async preflight() {
      calls.push("scope");
    },
    async create() {
      calls.push("create");
      return {
        id: "guest",
        prepare: async () => {
          calls.push("prepare");
          return sampleImage;
        },
        verify: async () => {
          calls.push("test");
          return verdict;
        },
        ...overrides.guest,
      };
    },
    async destroy(id) {
      assert.equal(id, "guest");
      calls.push("destroy");
    },
    ...overrides.provider,
  };
  const store = new JobStore(pool, overrides.edition || "enterprise", { ...policy, ...overrides.policy });
  const worker = new DevelopmentWorker(store, access, draft, provider);
  const api = new DevelopmentService(store, access, worker);
  const post = (path, body, who = owner) => api.handle(who, "POST", path, body);
  const get = (path, who = owner) => api.handle(who, "GET", path);
  const create = async () => {
    const reply = await post("/", input());
    assert.equal(reply.status, 202, JSON.stringify(reply.body));
    return reply.body.id;
  };
  return { calls, store, worker, api, post, get, create };
}

before(async () => {
  await admin.connect();
  await admin.query("CREATE SCHEMA " + schema);
  assert.equal((await q("SELECT current_schema()")).rows[0].current_schema, schema);
  await q(await readFile(new URL("../../lib/lukas-core/spend.sql", import.meta.url), "utf8"));
  await q(
    "INSERT INTO lukas_spend_accounts(id,limit_microusd,expires_at,active) VALUES('lab',1000000,now()+interval '1 day',true)",
  );
  await q("INSERT INTO lukas_spend_routes VALUES('lab','local','fixture',4096,10000)");
  await lab().store.init();
});
beforeEach(async () => {
  await q("TRUNCATE lukas_development_jobs");
});
after(async () => {
  await pool.end();
  await admin.query("DROP SCHEMA " + schema + " CASCADE");
  await admin.end();
});

test("idempotent admission, one slot across replicas, release only the verified owner's revision", async () => {
  const first = lab(),
    second = lab();
  const body = input();
  const sent = await Promise.all([first.post("/", body), second.post("/", body)]);
  const id = sent[0].body.id;
  assert.ok(id);
  assert.equal(sent[1].body.id, id);
  assert.equal((await second.post("/", { ...body, brief: "changed" })).status, 409);
  assert.equal((await first.post("/", input())).body.error, "busy");
  assert.equal((await first.get(key(id), "colleague")).status, 404);
  assert.equal((await first.post(key(id, "cancel"), {}, "colleague")).status, 404);
  assert.equal((await first.get(key(id), "stranger")).status, 403);
  assert.equal((await lab({ edition: "personal" }).get(key(id))).status, 404);
  await Promise.all([first.worker.wake(), second.worker.wake()]);
  const events = [...first.calls, ...second.calls];
  assert.deepEqual(events, ["scope", "charged", "scope", "create", "prepare", "test", "destroy"]);
  const job = (await first.get(key(id))).body;
  assert.equal(job.state, "review", JSON.stringify(job));
  assert.equal(job.attempt, 1);
  assert.deepEqual(job.usage, [{ input: 120, output: 64 }]);
  assert.ok(!JSON.stringify(job).includes(policy.token));
  const decision = { revision: job.result.revision };
  assert.equal((await first.post(key(id, "download"), decision)).status, 409);
  assert.equal((await first.post(key(id, "accept"), { revision: "a".repeat(64) })).status, 409);
  assert.equal((await first.post(key(id, "accept"), decision, "colleague")).status, 404);
  assert.equal((await first.post(key(id, "deploy"), decision)).status, 404);
  assert.equal((await first.post(key(id, "accept"), decision)).status, 200);
  assert.equal((await first.post(key(id, "accept"), decision)).status, 409);
  assert.equal((await first.post(key(id, "download"), decision, "colleague")).status, 404);
  const download = (await first.post(key(id, "download"), decision)).body;
  const files = unzipSync(Buffer.from(download.zip, "base64"));
  assert.equal((await first.post(key(id, "download"), decision)).body.zip, download.zip);
  assert.deepEqual(Object.keys(files).sort(), [
    "README.txt",
    "app.js",
    "checks.json",
    "desktop-after.jpg",
    "desktop.jpg",
    "index.html",
    "mobile-after.jpg",
    "mobile.jpg",
    "style.css",
  ]);
  assert.equal(Buffer.from(files["app.js"]).toString(), sample.js);
  assert.equal(JSON.parse(Buffer.from(files["checks.json"]).toString()).revision, decision.revision);
  await q(
    "UPDATE lukas_development_jobs SET evidence=jsonb_set(evidence,'{project,js}',to_jsonb('changed'::text))",
  );
  assert.equal((await first.post(key(id, "download"), decision)).status, 409);
});

test("repair within the same machine, explicit revision request invalidates the old decision, no silent overrun", async () => {
  let tests = 0;
  const lab1 = lab({
    draft: async (assignment, failure) => {
      if (tests === 1) {
        assert.equal(failure, "overflow");
        assert.equal(assignment.previous.title, sample.title);
      }
      return JSON.stringify(sample);
    },
    guest: { verify: async () => (++tests === 1 ? { passed: false, reason: "overflow" } : verdict) },
  });
  const id = await lab1.create();
  await lab1.worker.wake();
  const job = (await lab1.get(key(id))).body;
  assert.deepEqual(job.failures, ["overflow"]);
  assert.equal(job.attempt, 2);
  assert.equal(lab1.calls.filter((s) => s === "create").length, 1);
  const revision = job.result.revision;
  const body = {
    feedback: "Add a footer",
    requestId: randomUUID(),
    model: "local:fixture",
    maxMicros: 90_000,
    revision,
  };
  const next = await lab1.post(key(id, "revise"), body);
  assert.equal(next.status, 202);
  assert.equal((await lab1.post(key(id, "revise"), body)).body.id, next.body.id);
  assert.equal((await lab1.post(key(id, "accept"), { revision })).status, 409);
  await lab1.worker.wake();
  const revised = (await lab1.get(key(next.body.id))).body;
  assert.equal(revised.state, "review");
  assert.notEqual(revised.result.revision, revision);
  assert.equal((await lab1.post(key(next.body.id, "discard"), { revision: revised.result.revision })).status, 200);
  assert.deepEqual((await lab1.get("/")).body.jobs, []);
  assert.equal((await lab1.post("/", input())).body.error, "budget-unavailable");
});

test("refuse an unquoted amount, private material, repeated keys or infrastructure options without charging", async () => {
  const x = lab();
  assert.equal((await x.post("/", { ...input(), model: "local:other" })).body.error, "quote-changed");
  assert.equal((await x.post("/", { ...input(), maxMicros: 1 })).body.error, "quote-changed");
  assert.equal(
    (await x.post("/", { ...input(), brief: "password=notarealpassword" })).body.error,
    "sensitive-input",
  );
  assert.equal((await x.post("/", { ...input(), env: { something: true } })).status, 400);
  assert.equal((await x.post("/", '{"brief":"a","brief":"b"}')).status, 400);
  assert.equal((await x.post("/", { ...input(), brief: " " })).status, 400);
  assert.deepEqual((await x.get("/")).body.jobs, []);
  assert.equal((await lab({ access: { canRun: async () => false } }).post("/", input())).status, 403);
  assert.equal((await lab({ policy: { account: "missing" } }).post("/", input())).status, 503);
  assert.deepEqual(x.calls, []);
});

test("cancel while a test is in progress, destroy before releasing the slot and suppress late output", async () => {
  let enter, finish;
  const entered = new Promise((resolve) => {
    enter = resolve;
  });
  const held = new Promise((resolve) => {
    finish = resolve;
  });
  const x = lab({
    guest: {
      verify: () => {
        enter();
        return held;
      },
    },
  });
  const id = await x.create();
  const work = x.worker.wake();
  await entered;
  assert.equal((await x.post(key(id, "cancel"), {})).status, 202);
  await work;
  finish(verdict);
  assert.equal((await x.get(key(id))).body.state, "cancelled");
  assert.equal((await x.get(key(id))).body.result, undefined);
  assert.equal(x.calls.at(-1), "destroy");
  const next = await x.create();
  assert.equal((await x.post(key(next, "cancel"), {})).status, 202);
  await x.worker.wake();
  assert.equal((await x.get(key(next))).body.state, "cancelled");
  assert.equal(x.calls.filter((c) => c === "create").length, 1);
});

test("keep the global slot when deletion fails, retry only the known guest, never replay the model", async () => {
  const x = lab({
    provider: {
      destroy: async () => {
        throw Error("opaque");
      },
    },
  });
  const id = await x.create();
  await x.worker.wake();
  assert.equal((await x.get(key(id))).body.state, "blocked");
  assert.equal((await x.get(key(id))).body.result, undefined);
  assert.equal((await x.post("/", input())).body.error, "busy");
  await q("UPDATE lukas_development_jobs SET updated_at=now()-interval '3 minutes'");
  const wrong = lab({ policy: { environmentId: randomUUID() } });
  await wrong.worker.wake();
  assert.deepEqual(wrong.calls, []);
  const resumed = lab();
  await resumed.worker.wake();
  assert.deepEqual(resumed.calls, ["destroy"]);
  assert.equal((await resumed.get(key(id))).body.state, "failed");
  assert.equal((await resumed.get("/")).body.quote.busy, false);
});

test("a lost create acknowledgement is quarantined, with zero blind retries", async () => {
  const x = lab({
    provider: {
      create: async () => {
        throw Error("ambiguous response");
      },
    },
  });
  const id = await x.create();
  await x.worker.wake();
  await q("UPDATE lukas_development_jobs SET updated_at=now()-interval '3 minutes'");
  await x.worker.wake();
  const job = (await x.get(key(id))).body;
  assert.equal(job.state, "blocked");
  assert.equal(job.error, "cleanup-pending");
  assert.deepEqual(x.calls, ["scope", "charged", "scope"]);
  assert.equal((await x.post("/", input())).body.error, "busy");
});

test("reject unknown fields from the model three times without creating a VM", async () => {
  const x = lab({ draft: async () => JSON.stringify({ ...sample, exec: "not allowed" }) });
  const id = await x.create();
  await x.worker.wake();
  const job = (await x.get(key(id))).body;
  assert.equal(job.state, "failed");
  assert.deepEqual(job.failures, ["invalid-output", "invalid-output", "invalid-output"]);
  assert.deepEqual(x.calls, ["scope", "charged", "charged", "charged"]);
});

test("recover stale jobs without a new model call and expire private data", async () => {
  const x = lab();
  const id = await x.create();
  const abandoned = await x.store.claim();
  await x.store.progress(abandoned, "creating");
  await x.store.attach(abandoned, "guest");
  await q("UPDATE lukas_development_jobs SET updated_at=now()-interval '91 seconds'");
  await x.worker.wake();
  assert.deepEqual(x.calls, ["destroy"]);
  assert.equal((await x.get(key(id))).body.error, "interrupted");
  const next = await x.create();
  await x.worker.wake();
  await q("UPDATE lukas_development_jobs SET expires_at=now()-interval '1 second'");
  assert.equal((await x.get(key(next))).status, 404);
  await x.worker.wake();
  assert.equal(
    (
      await q(
        "SELECT count(*)::int AS n FROM lukas_development_jobs WHERE evidence IS NOT NULL OR assignment<>'{}'::jsonb",
      )
    ).rows[0].n,
    0,
  );
});

test("revoked permissions or exceeded deadlines stop execution before a second charge", async () => {
  let permission = true;
  const x = lab({
    access: { canRun: async () => permission },
    guest: {
      verify: async () => {
        permission = false;
        return { passed: false, reason: "interaction" };
      },
    },
  });
  const id = await x.create();
  await x.worker.wake();
  assert.equal((await x.get(key(id))).body.error, "denied");
  assert.deepEqual(x.calls, ["scope", "charged", "scope", "create", "prepare", "destroy"]);
  permission = true;
  const next = await x.create();
  await q("UPDATE lukas_development_jobs SET deadline=now()-interval '1 second' WHERE id=$1", [next]);
  await x.worker.wake();
  assert.equal((await x.get(key(next))).body.error, "timeout");
  assert.equal(x.calls.filter((c) => c === "charged").length, 1);
});

test(
  "cancel during provisioning and promptly remove a machine whose ID arrives late",
  { timeout: 5000 },
  async () => {
    const started = Promise.withResolvers(),
      created = Promise.withResolvers(),
      deleted = Promise.withResolvers();
    const x = lab({
      provider: {
        create() {
          started.resolve();
          return created.promise;
        },
        async destroy(id) {
          assert.equal(id, "late-guest");
          deleted.resolve();
        },
      },
    });
    const id = await x.create();
    const work = x.worker.wake();
    await started.promise;
    assert.equal((await x.post(key(id, "cancel"), {})).status, 202);
    await work;
    assert.equal((await x.get(key(id))).body.state, "blocked");
    created.resolve({ id: "late-guest" });
    await deleted.promise;
    for (let i = 0; i < 10; i++) {
      if ((await x.get(key(id))).body.state === "cancelled") break;
    }
    assert.equal((await x.get(key(id))).body.state, "cancelled");
    assert.equal((await x.get("/")).body.quote.busy, false);
  },
);

test("optional records mode is server-selected, bound to the exact reviewed version and packaged without stored data", async () => {
  const { post, get, worker } = lab();
  assert.equal((await post("/", { ...input(), storage: "production" })).status, 400);
  const started = await post("/", { ...input(), storage: "sqlite" });
  assert.equal(started.status, 202);
  await worker.wake();
  const id = started.body.id;
  const job = (await get(key(id))).body;
  assert.equal(job.storage, "sqlite");
  const decision = { revision: job.result.revision };
  const again = await post(key(id, "revise"), {
    requestId: randomUUID(),
    model: "local:fixture",
    maxMicros: 90_000,
    ...decision,
    feedback: "New heading",
  });
  assert.equal(again.status, 202);
  await worker.wake();
  const copy = (await get(key(again.body.id))).body;
  assert.equal(copy.storage, "sqlite");
  const accept = { revision: copy.result.revision };
  assert.equal((await post(key(copy.id, "accept"), accept)).status, 200);
  const data = (await post(key(copy.id, "download"), accept)).body.zip;
  const files = unzipSync(Buffer.from(data, "base64"));
  assert.ok(files["server.cjs"]);
  assert.ok(!files["prototype.sqlite"]);
  assert.equal(JSON.parse(Buffer.from(files["checks.json"]).toString()).storage, "sqlite");
  await q("UPDATE lukas_development_jobs SET assignment = assignment - 'storage' WHERE state='accepted'");
  assert.equal((await post(key(copy.id, "download"), accept)).status, 409);
});

test("a service added while drafting prevents creation even after initial admission", async () => {
  let checks = 0;
  const x = lab({
    provider: {
      preflight: async () => {
        if (++checks > 1) throw Error("Now occupied");
      },
    },
  });
  const id = await x.create();
  await x.worker.wake();
  assert.equal((await x.get(key(id))).body.state, "failed");
  assert.deepEqual(x.calls, ["charged"]);
  assert.equal(checks, 2);
});

test("shutdown waits for confirmed deletion and never starts another paid step", { timeout: 8_000 }, async () => {
  let entered, cleaning, release;
  const running = new Promise((resolve) => {
    entered = resolve;
  });
  const removing = new Promise((resolve) => {
    cleaning = resolve;
  });
  const removed = new Promise((resolve) => {
    release = resolve;
  });
  const x = lab({
    guest: {
      verify: async () => {
        entered();
        return new Promise(() => {});
      },
    },
    provider: {
      destroy: async () => {
        cleaning();
        await removed;
      },
    },
  });
  const id = await x.create();
  const work = x.worker.wake();
  await running;
  const stopping = x.api.stop();
  await removing;
  assert.equal((await x.get(key(id))).body.state, "cleaning");
  assert.equal((await x.post("/", input())).body.error, "busy");
  release();
  await Promise.all([stopping, work]);
  const stopped = await x.get(key(id));
  assert.equal(stopped.body.state, "failed");
  assert.equal(stopped.body.error, "interrupted");
  const next = await x.create();
  await x.worker.wake();
  assert.equal((await x.get(key(next))).body.state, "queued");
  assert.equal(x.calls.filter((event) => event === "charged").length, 1);
});
