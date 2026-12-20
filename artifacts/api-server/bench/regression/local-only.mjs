// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { Socket } from "node:net";

// Test-process guardrail for our Node clients. This is not a sandbox for third-party code.
// Keep the HTTP integration probe on numeric loopback. No hostname lookups for connections.
export function isLoopback(args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof options === "object" && options !== null ? options.host : args[1];
  return !options?.path && (host === "127.0.0.1" || host === "::1");
}

export function isolate() {
  const allowed = new Set(["PATH", "Path", "SystemRoot", "TEMP", "TMP", "TMPDIR", "LANG", "CI", "TZ"]);
  for (const key of Object.keys(process.env)) if (!allowed.has(key)) delete process.env[key];
  process.env.TZ = "UTC";
  const connect = Socket.prototype.connect;
  Socket.prototype.connect = function (...args) {
    if (!isLoopback(args)) throw new Error("Offline replay denied a non-loopback connection");
    return Reflect.apply(connect, this, args);
  };
}
