// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { observeRuntime } from "./runtime-ready.mjs";

const base = "http://127.0.0.1:18087";
const child = () => Object.assign(new EventEmitter(), { exitCode: null, signalCode: null });
const supervisor = child();
let probes = 0;
const ready = observeRuntime(supervisor, base, async (url, options) => {
  assert.equal(url, base + "/health");
  assert.equal(options.method ?? "GET", "GET");
  assert.equal(options.redirect, "error");
  if (++probes === 2) throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
  return Response.json({ ok: true, runtime: "lukas" });
});
await ready(0);
supervisor.emit("message", "drain");
await assert.rejects(ready(1, 25), /timed out/);
assert.equal(probes, 1, "The old healthy worker cannot confirm a restart");
supervisor.emit("message", "enterprise:restarting");
await ready(1);
assert.equal(probes, 3);
supervisor.emit("message", "enterprise:restarting");
await assert.rejects(ready(1), /Unexpected Enterprise restart/);
for (const state of [{ exitCode: 1 }, { signalCode: "SIGTERM" }])
  await assert.rejects(observeRuntime(Object.assign(child(), state), base)(0), /supervisor exited/);
for (const result of [Response.json({}, { status: 500 }), Response.json({ ok: false }), Response.json({ ok: true, runtime: "other" })])
  await assert.rejects(observeRuntime(child(), base, async () => result)(0), assert.AssertionError);
// A slow, healthy replacement must also pass once it can accept requests.
const slow = child();
let attempts = 0;
const afterDrain = observeRuntime(slow, base, async () => {
  attempts++;
  return Response.json({ ok: true, runtime: "lukas" });
});
const replacement = afterDrain(1);
setTimeout(() => slow.emit("message", "enterprise:restarting"), 1800);
await replacement;
assert.equal(attempts, 1, "Do not probe until the old worker has left");
console.log("PASS Enterprise startup, replacement worker, failure and single-use restart boundary");
