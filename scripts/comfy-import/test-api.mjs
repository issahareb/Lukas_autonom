// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { modelImport } from "../../artifacts/api-server/src/model-import.ts";
import { randomBytes } from "node:crypto";
const secret = () => randomBytes(32).toString("hex");
const owner = (process.env.LUKAS_API_TOKEN = secret()),
  token = (process.env.COMFY_IMPORT_TOKEN = secret());
process.env.COMFY_IMPORT_ENABLED = "1";
process.env.LUKAS_MODEL_PRIVACY = "standard";
const worker = "a".repeat(32),
  link = "https://huggingface.co/example/model";
const info = {
  name: "test.safetensors",
  bytes: 12000,
  folder: "checkpoints",
  sha256: "c".repeat(64),
  revision: "a".repeat(40),
};
function setup() {
  let now = 0,
    permitted = true;
  const handler = modelImport(
    async () => permitted,
    () => now,
  );
  async function send(path, auth, body) {
    let result;
    const obj = {
      set() {},
      json(data) {
        result = { status: 200, data };
      },
      sendStatus(status) {
        result = { status };
      },
    };
    await handler(
      {
        body,
        path,
        headers: { authorization: "Bearer " + auth },
        is: () => true,
      },
      obj,
    );
    return result;
  }
  const user = (op, data = {}) => send("/owner", owner, { op, ...data });
  const pod = (op, data = {}) =>
    send("/worker", token, { worker, op, ...data });
  async function offer() {
    await pod("poll");
    const {
      data: {
        job: { id },
      },
    } = await user("inspect", { link });
    assert.deepEqual((await pod("poll")).data, { action: "inspect", id, link });
    assert.equal((await pod("offer", { id, choices: [info] })).status, 204);
    return { id, sha256: info.sha256, folder: "loras", confirm: true };
  }
  return {
    user,
    pod,
    send,
    offer,
    tick() {
      now += 601000;
    },
    stop() {
      permitted = false;
    },
  };
}
test("owner and worker are separate", async () => {
  const { send } = setup();
  assert.equal(
    (await send("/worker", owner, { op: "poll", worker })).status,
    401,
  );
  assert.equal((await send("/owner", token, { op: "approve" })).status, 401);
});
test("disabled by default", async () => {
  delete process.env.COMFY_IMPORT_ENABLED;
  try {
    assert.equal((await setup().user("status")).status, 503);
  } finally {
    process.env.COMFY_IMPORT_ENABLED = "1";
  }
});
test("temporary and managed access both require an explicit operator opt-in", async () => {
  try {
    for (const key of [token, undefined]) {
      if (key) process.env.COMFY_IMPORT_TOKEN = key;
      else delete process.env.COMFY_IMPORT_TOKEN;
      for (const mode of [undefined, "0", "true", ""]) {
        if (mode === undefined) delete process.env.COMFY_IMPORT_ENABLED;
        else process.env.COMFY_IMPORT_ENABLED = mode;
        const {user, pod} = setup();
        assert.equal((await user("pair", { fingerprint: secret(), confirm: true })).status, 503);
        assert.equal((await user("inspect", { link })).status, 503);
        assert.equal((await pod("poll")).status, 503);
      }
    }
  } finally {
    process.env.COMFY_IMPORT_TOKEN = token;
    process.env.COMFY_IMPORT_ENABLED = "1";
  }
});
test("private mode and policy block new work", async () => {
  const { user, pod, stop } = setup();
  await pod("poll");
  process.env.LUKAS_MODEL_PRIVACY = "local";
  try {
    assert.equal((await user("inspect", { link })).status, 403);
  } finally {
    process.env.LUKAS_MODEL_PRIVACY = "standard";
  }
  stop();
  assert.equal((await user("inspect", { link })).status, 403);
});
test("offline or untrusted source fails", async () => {
  const { user, pod } = setup();
  assert.equal((await user("inspect", { link })).status, 409);
  await pod("poll");
  for (const url of [
    "https://localhost/a",
    link + "?access_token=X",
    link + "/blob/main/file.ckpt",
    "https://huggingface.co.evil.invalid/me/repo",
  ]) {
    assert.equal((await user("inspect", { link: url })).status, 400);
  }
});
test("one shot and bound to worker, hash, destination and confirmation", async () => {
  const { pod, user, offer } = setup();
  const cmd = await offer();
  assert.equal((await pod("poll")).status, 204);
  for (const bad of [
    { confirm: false },
    { folder: "../" },
    { sha256: "f".repeat(64) },
  ]) {
    assert.equal((await user("approve", { ...cmd, ...bad })).status, 400);
  }
  const states = await Promise.all([
    user("approve", cmd),
    user("approve", cmd),
  ]);
  assert.deepEqual(states.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await pod("poll", { worker: "b".repeat(32) })).status, 409);
  const { data } = await pod("poll");
  assert.deepEqual(data.selected, { ...info, folder: "loras" });
  assert.equal((await pod("poll")).status, 204);
  assert.equal(
    (
      await pod("finish", {
        ...cmd,
        phase: "installed",
        filename: info.sha256 + ".safetensors",
      })
    ).status,
    409,
  );
  assert.equal((await pod("publish", cmd)).status, 204);
  assert.equal(
    (
      await pod("finish", {
        ...cmd,
        phase: "installed",
        filename: info.sha256 + ".safetensors",
      })
    ).status,
    204,
  );
  const final = (await user("status")).data;
  assert.equal(final.job.phase, "installed");
  assert.ok(!JSON.stringify(final).includes(token));
});
test("expired offer cannot be approved", async () => {
  const { user, tick, offer } = setup();
  const cmd = await offer();
  tick();
  assert.equal((await user("approve", cmd)).status, 409);
});
test("cancellation prevents publishing", async () => {
  const { user, pod, offer } = setup();
  const cmd = await offer();
  await user("approve", cmd);
  await pod("poll");
  assert.equal((await user("cancel", cmd)).status, 200);
  assert.equal((await pod("publish", cmd)).status, 409);
});
test("stop during download blocks publication", async () => {
  const { user, pod, offer, stop } = setup();
  const cmd = await offer();
  await user("approve", cmd);
  await pod("poll");
  stop();
  assert.equal((await pod("publish", cmd)).status, 403);
});
test("temporary binding requires owner opt-in and accepts proof only from paired worker", async () => {
  const { createHmac } = await import("node:crypto");
  const fingerprint = createHmac("sha256", Buffer.from(token, "hex"))
    .update("lukas/comfy/pairing/v1")
    .digest("hex");
  delete process.env.COMFY_IMPORT_TOKEN;
  process.env.COMFY_IMPORT_ENABLED = "1";
  try {
    const { user, pod, send, tick } = setup();
    assert.equal((await pod("poll")).status, 401);
    assert.equal((await user("pair", { fingerprint })).status, 400);
    assert.equal(
      (await user("pair", { fingerprint, confirm: true })).data.pairing,
      "paired",
    );
    assert.equal(
      (await send("/worker", fingerprint, { op: "poll", worker })).status,
      401,
    );
    assert.equal((await pod("poll")).status, 204);
    assert.equal((await user("status")).data.online, true);
    assert.equal((await user("disconnect")).data.online, false);
    assert.equal((await pod("poll")).status, 401);
    await user("pair", { fingerprint, confirm: true });
    for (let n = 0; n < 73; n++) tick();
    assert.equal((await pod("poll")).status, 401);
  } finally {
    process.env.COMFY_IMPORT_TOKEN = token;
    process.env.COMFY_IMPORT_ENABLED = "1";
  }
});
test("bundle, then select only a verified model with explicit confirmation", async () => {
  const { user, pod } = setup();
  await pod("poll");
  assert.equal(
    (await user("render", { key: "sdxl", prompt: "cube", confirm: true }))
      .status,
    400,
  );
  assert.equal(
    (await user("bundle", { key: "all", confirm: true })).status,
    200,
  );
  const { data } = await pod("poll");
  assert.equal(data.action, "bundle");
  assert.equal(data.key, "all");
  assert.equal((await pod("progress", { id: data.id, files: 11 })).status, 204);
  assert.equal(
    (await pod("finish", { id: data.id, phase: "verified" })).status,
    204,
  );
  assert.equal((await user("status")).data.ready.length, 5);
  assert.equal(
    (await user("render", { key: "sdxl", prompt: "cube" })).status,
    400,
  );
  assert.equal(
    (await user("template", { key: "sdxl", prompt: "blocked", confirm: true }))
      .status,
    400,
  );
  const queued = await user("template", { key: "sdxl", confirm: true });
  assert.equal(queued.status, 200);
  assert.deepEqual((await pod("poll")).data, {
    id: queued.data.job.id,
    key: "sdxl",
    action: "template",
  });
  assert.equal((await pod("poll")).status, 204);
});

test("worker pairing matches the Pod and cannot reuse the owner's credential", async () => {
  const { execFileSync } = await import("node:child_process");
  const fingerprint = (v) =>
    execFileSync(
      "python3",
      [
        "-ISB",
        "-c",
        "import sys,runpy;print(runpy.run_path('scripts/comfy-import/worker.py')['pairing_fingerprint'](sys.stdin.read()))",
      ],
      { input: v, encoding: "utf8" },
    ).trim();
  delete process.env.COMFY_IMPORT_TOKEN;
  process.env.COMFY_IMPORT_ENABLED = "1";
  try {
    const { user, pod, send } = setup();
    await user("pair", { fingerprint: fingerprint(owner), confirm: true });
    assert.equal(
      (await send("/worker", owner, { op: "poll", worker })).status,
      401,
    );
    await user("disconnect");
    await user("pair", { fingerprint: fingerprint(token), confirm: true });
    assert.equal((await pod("poll")).status, 204);
  } finally {
    process.env.COMFY_IMPORT_TOKEN = token;
    process.env.COMFY_IMPORT_ENABLED = "1";
  }
});
