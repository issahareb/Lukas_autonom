// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import { planJobs } from "../../artifacts/api-server/src/plan-jobs.ts";
import { lukasAuth } from "../../artifacts/api-server/src/middlewares/auth.ts";

test("Independent plan sessions, no redispatch, emergency stop, timeouts", async (t) => {
  process.env.LUKAS_API_TOKEN = "test";
  delete process.env.LUKAS_MODEL_PRIVACY;
  delete process.env.LUKAS_ROUTE_POLICY;
  let now = 1000000,
    allow = true;
  const app = express();
  app.use(express.json());
  const handler = planJobs(
    async () => allow,
    () => now,
  );
  app.post(["/claim", "/finish", "/poll"], handler);
  app.post("/:op", lukasAuth, handler);
  const srv = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => srv.once("listening", resolve));
  t.after(() => srv.close());
  const url = "http://127.0.0.1:" + srv.address().port + "/";
  async function post(op, key, args = {}, status = 200, auth = true) {
    const res = await fetch(url + op, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: auth ? "Bearer test" : "",
      },
      body: JSON.stringify({ key, ...args }),
    });
    assert.equal(res.status, status, op);
    return status === 200 ? res.json() : null;
  }
  await post("start", null, {}, 401, false);
  for (const mode of ["local", "europe", "loopback", "bad"]) {
    process.env.LUKAS_MODEL_PRIVACY = mode;
    await post("start", null, {}, 412);
  }
  delete process.env.LUKAS_MODEL_PRIVACY;
  const a = await post("start"),
    b = await post("start");
  const opts = { models: ["sample"] };
  const d = await post("claim", a.code, opts, 200, false);
  await post("claim", a.code, opts, 403);
  const d2 = await post("claim", b.code, opts);
  await post("poll", a.key, {}, 403);
  await post("status", d.key, {}, 403);
  const task = { id: randomUUID(), model: "sample", prompt: "Test" };
  await post(
    "submit",
    a.key,
    { ...task, prompt: "password=examplesynthetic123456" },
    400,
  );
  await post("submit", a.key, { ...task, model: "unlisted" }, 400);
  process.env.LUKAS_ROUTE_POLICY = '{"chat":["openai:other"]}';
  await post("submit", a.key, task, 400);
  delete process.env.LUKAS_ROUTE_POLICY;
  await post("submit", a.key, task);
  await post("submit", a.key, task, 409);
  assert.deepEqual(await post("poll", d2.key), {});
  const polls = await Promise.all([post("poll", d.key), post("poll", d.key)]);
  assert.deepEqual(
    polls.filter((x) => x.prompt),
    [task],
  );
  const finish = { id: task.id, state: "done", text: "hello" };
  await post("finish", d2.key, finish);
  assert.equal((await post("status", a.key)).job.state, "running");
  await post("finish", d.key, finish);
  await post("finish", d.key, { ...finish, text: "duplicate" });
  assert.equal((await post("status", a.key)).job.text, "hello");
  assert.equal((await post("status", b.key)).job, undefined);
  await post("submit", a.key, task, 409);
  const next = async () => {
    const id = randomUUID();
    await post("submit", a.key, { ...task, id });
    await post("poll", d.key);
    return id;
  };
  let id = await next();
  await post("cancel", a.key, { id });
  await post("finish", d.key, { ...finish, id });
  assert.equal((await post("status", a.key)).job.state, "cancelled");
  id = await next();
  allow = false;
  assert.deepEqual(await post("poll", d.key, { id }), {});
  assert.equal((await post("status", a.key)).job.state, "blocked");
  allow = true;
  id = await next();
  now += 46000;
  assert.deepEqual(await post("poll", d.key), {});
  assert.equal((await post("status", a.key)).job.state, "interrupted");
  id = await next();
  await post("finish", d.key, { id, state: "limit" });
  await post("submit", a.key, { ...task, id: randomUUID() }, 409);
  await post("disconnect", a.key);
  await post("poll", d.key, {}, 403);
  now += 10800001;
  await post("status", b.key, {}, 403);
});
