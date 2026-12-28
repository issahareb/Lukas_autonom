// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import assert from "node:assert/strict";
import { shadowRelay } from "../../artifacts/api-server/src/shadow.ts";
process.env.LUKAS_API_TOKEN = "test";
import { checkPlan } from "../../artifacts/api-server/src/shadow-model.ts";
assert.deepEqual(checkPlan('{"text":"Gedicht"}'), { text: "Gedicht" });
assert.deepEqual(checkPlan('{"apps":["notepad","calc"]}'), {
  apps: ["notepad", "calc"],
});
for (const raw of [
  '{"apps":["cmd"]}',
  '{"apps":["calc","calc"]}',
  '{"text":"a","text":"b"}',
  '{"text":"a","cmd":"x"}',
  '{"url":"file:///x"}',
])
  assert.throws(() => checkPlan(raw));
let calls = 0;
const app = express();
app.use(express.json());
app.post(
  "/api/shadow/:path",
  shadowRelay(async () => {
    calls++;
    return { text: "synthetic" };
  }),
);
const server = app.listen(0, "127.0.0.1", async () => {
  const post = (path, key, cmd, extra = {}) =>
    fetch("http://127.0.0.1:" + server.address().port + "/api/shadow/" + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, cmd, ...extra }),
    });
  try {
    assert.equal((await post("start")).status, 404);
    process.env.LUKAS_SHADOW = "1";
    const { key, code } = await (await post("start")).json();
    assert.equal((await post("claim", "wrong")).status, 403);
    const d = await (await post("claim", code)).json();
    assert.equal((await post("claim", code)).status, 403);
    assert.equal((await post("wait", key)).status, 403);
    assert.equal((await post("send", d.key, "test")).status, 403);
    assert.equal((await post("send", key, "test")).status, 409);
    const pending = post("wait", d.key);
    for (let i = 0; i < 30; i++)
      if ((await (await post("status", key)).json()).ready) break;
    assert.equal((await post("send", key, "Lukas Klick")).status, 200);
    assert.equal((await (await pending).json()).cmd, "Lukas Klick");
    assert.equal((await post("send", key, "Stopp")).status, 200);
    assert.equal((await post("wait", d.key)).status, 403);
    const key2 = await (await post("start")).json();
    const denied = await (await post("claim", key2.code)).json();
    const id = { id: "a".repeat(26) };
    assert.equal((await post("plan", denied.key, "test", id)).status, 403);
    const session = await (
      await post("start", undefined, undefined, { ai: true })
    ).json();
    const device = await (await post("claim", session.code)).json();
    assert.equal(device.ai, true);
    assert.equal((await post("plan", session.key, "test", id)).status, 403);
    assert.equal((await post("plan", device.key, "test")).status, 400);
    assert.equal(
      (await post("plan", device.key, "password=notarealpassword123456789", id))
        .status,
      400,
    );
    assert.equal(calls, 0);
    for (let n = 0; n < 10; n++) {
      const request = { id: "b".repeat(25) + n };
      assert.equal(
        (await post("plan", device.key, "gedicht", request)).status,
        200,
      );
      assert.equal(
        (await post("plan", device.key, "gedicht", request)).status,
        409,
      );
    }
    assert.equal((await post("plan", device.key, "test", id)).status, 409);
    assert.equal(calls, 10);
    console.log("Relay OK");
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
