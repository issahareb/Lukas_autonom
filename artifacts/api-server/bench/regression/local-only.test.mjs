// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { Socket } from "node:net";
import test from "node:test";
import { isLoopback, isolate } from "./local-only.mjs";

test("the test process strips provider configuration and blocks external sockets", () => {
  for (const args of [[80, "127.0.0.1"], [{host:"::1", port:8080}], [[{host:"127.0.0.1"}]]]) {
    assert.ok(isLoopback(args));
  }
  for (const args of [[80], ["named.sock"], [{host:"localhost"}], [{host:"127.0.0.1",path:"other.sock"}], [443,"example.org"]]) {
    assert.ok(!isLoopback(args));
  }
  // Exercise the guard without letting the test make a connection even on failure.
  const real = Socket.prototype.connect;
  Socket.prototype.connect = () => { throw new Error("transport reached"); };
  const env = {...process.env};
  try {
    process.env.FAKE_API_KEY = "test-only";
    isolate();
    assert.equal(process.env.FAKE_API_KEY, undefined);
    assert.throws(() => new Socket().connect(443, "example.org"), /Offline replay denied/);
  } finally {
    Socket.prototype.connect = real;
    delete process.env.FAKE_API_KEY;
    Object.assign(process.env, env);
  }
});
