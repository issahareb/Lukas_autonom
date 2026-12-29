// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import { standalonePlanText } from "../../lib/lukas-core/src/agent/plan-routing.ts";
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
  const auto = {
    id: randomUUID(),
    model: "sample",
    prompt: "Schreib ein Gedicht über Limonen",
    previous: null,
  };
  await post("automatic", b.key, auto, 401, false);
  await post("automatic", d2.key, auto, 403);
  await post("dispatch", b.key, auto, 409);
  await post("automatic", b.key, { model: "unknown" }, 409);
  assert.deepEqual(await post("automatic", b.key, { model: "sample" }), {
    automatic: "sample",
  });
  await post("dispatch", a.key, auto, 409);
  await post("dispatch", b.key, { ...auto, prompt: "Ruf eine Firma an" }, 400);
  await post(
    "dispatch",
    b.key,
    { ...auto, prompt: "Schreib ein Gedicht password=examplesynthetic123456" },
    400,
  );
  await post("dispatch", b.key, { ...auto, model: "unknown" }, 409);
  assert.equal((await post("status", b.key)).remaining, 10);
  await post("dispatch", b.key, auto);
  await post("dispatch", b.key, auto, 409);
  assert.deepEqual(await post("poll", d2.key), {
    id: auto.id,
    model: auto.model,
    prompt: auto.prompt,
  });
  await post("finish", d2.key, {
    id: auto.id,
    state: "done",
    text: "synthetic",
  });
  const followup = { ...auto, id: randomUUID() };
  await post("dispatch", b.key, followup, 409);
  assert.equal((await post("status", b.key)).job.text, "synthetic");
  await post("automatic", b.key, { model: null });
  await post("dispatch", b.key, { ...followup, previous: auto.id }, 409);
  await post("automatic", b.key, { model: "sample" });
  await post("dispatch", b.key, { ...followup, previous: auto.id });
  await post("poll", d2.key);
  await post("finish", d2.key, { id: followup.id, state: "limit" });
  await post(
    "dispatch",
    b.key,
    { ...auto, id: randomUUID(), previous: followup.id },
    409,
  );
  assert.equal((await post("status", b.key)).remaining, 8);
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
  assert.equal((await post("status", b.key)).job.state, "limit");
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

test("Plan selection accepts standalone writing and asks about tools, context or sensitive content", () => {
  for (const prompt of [
    "Lukas, bitte schreib mir ein kurzes Gedicht über den Winter.",
    "Schreibe eine Python-Funktion für Primzahlen",
    "Erstelle eine Checkliste für eine Messe",
    "Erkläre die Photosynthese",
    "Plan a walking tour of Vienna",
    "Translate into French: Good morning, friends.",
    "Fasse zusammen: Am Flughafen entstehen Verspätungen.",
    "Analyze these numbers: 8, 10, 12, 14",
  ])
    assert.equal(standalonePlanText(prompt), true, prompt);
  for (const prompt of [
    "/heute",
    "ok mach weiter",
    "Ruf Peter an",
    "Schreib mir ein Gedicht in den Editor",
    "Schreibe ein Gedicht und sende den Text",
    "Write a poem and post online",
    "Schreib den Text aus dem Anhang um",
    "Schreib einen Plan für meine Kunden",
    "Explain this again",
    "Write a plan for today",
    "Summarize the article",
    "Write a function and save to disk",
    "Schreib ein Gedicht ohne Abo",
    "Write a plan for https://example.com",
    "Schreib ein Gedicht für +49 12345678",
    "Erstelle einen Text mit der IBAN",
    "Write a story about x@example.com",
    "Schreib ein Gedicht " + "X".repeat(32000),
  ])
    assert.equal(standalonePlanText(prompt), false, prompt);
});
