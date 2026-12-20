// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Append-only observations for local access and restart rehearsals.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";

export const seconds = Number(process.env.SOAK_SECONDS ?? 0);
assert(Number.isSafeInteger(seconds) && seconds >= 0 && seconds <= 7 * 86400);
export const root = fileURLToPath(new URL("../../../../", import.meta.url));

export function observe(kind, inputs) {
  const sources = [...inputs, "artifacts/api-server/bench/regression/soak-log.mjs", "package-lock.json"];
  const inspect = () => Object.fromEntries(sources.map(name => [
    name, createHash("sha256").update(readFileSync(root + name)).digest("hex"),
  ]));
  const hashes = inspect();
  const stats = { requests: 0, denied: 0, restarted: 0, cycles: 0, maxRequestMs: 0 };
  const emit = record => console.log(JSON.stringify({ kind, utc: new Date().toISOString(), ...record }));
  const checked = async (call, expected) => {
    const before = performance.now();
    const response = await call();
    stats.maxRequestMs = Math.max(stats.maxRequestMs, Math.ceil(performance.now() - before));
    assert.equal(response.status, expected);
    stats.requests++;
    if (expected >= 400) stats.denied++;
    return response;
  };
  return {
    checked, stats,
    async run(tick, finish) {
      emit({ format: 1, seconds, node: process.version, hashes });
      const start = performance.now();
      const elapsed = () => Math.floor(performance.now() - start);
      // A short invocation exercises a complete restart cycle. Timed runs
      // use one-minute absolute deadlines, without accumulating request drift.
      const period = seconds === 0 ? 1 : 60_000;
      const count = seconds === 0 ? 2 : Math.max(1, Math.ceil(seconds / 60));
      for (let i = 0; i <= count; i++) {
        const deadline = seconds === 0 ? i : Math.min(i * period, seconds * 1000);
        while (elapsed() < deadline) await wait(Math.max(1, deadline - elapsed()));
        const restart = i > 0 && (seconds < 3600 ? i === 1 : i % 60 === 0);
        const metrics = await tick(i, restart, i === count);
        if (restart) stats.restarted++;
        stats.cycles++;
        if (i === count) {
          await finish();
          assert.deepEqual(inspect(), hashes, "Build changed during observation");
        }
        assert(elapsed() - deadline < 50_000, "Missed scheduled check");
        emit({ ...stats, ...metrics, elapsedMs: elapsed(), status: i === count ? "passed" : "running" });
      }
    },
  };
}

export function verifySoak(records, minimum) {
  const [header, ...samples] = records;
  assert(Number.isSafeInteger(minimum) && minimum >= 0);
  assert(["personal", "roles"].includes(header.kind) && header.format === 1 &&
    Object.keys(header.hashes).length >= 5 && Object.values(header.hashes).every(v => /^[a-f0-9]{64}$/.test(v)));
  assert(Number.isSafeInteger(header.seconds) && header.seconds >= minimum);
  const target = header.seconds * 1000;
  assert.equal(samples.length, 1 + (target ? Math.ceil(target / 60_000) : 2));
  let prev;
  for (const [i, row] of samples.entries()) {
    const final = i === samples.length - 1;
    const due = Math.min(i * 60_000, target);
    assert.equal(row.kind, header.kind);
    assert.equal(row.cycles, i + 1);
    assert.equal(row.status, final ? "passed" : "running");
    assert(row.elapsedMs >= due && row.elapsedMs <= due + 50_000);
    assert(Math.abs(Date.parse(row.utc) - Date.parse(header.utc) - row.elapsedMs) < 10_000);
    assert.equal(row.restarted, header.seconds < 3600 ? Math.min(i, 1) : Math.floor(i / 60));
    for (const k of ["requests", "denied", "maxRequestMs", "elapsedMs"]) {
      assert(Number.isSafeInteger(row[k]) && row[k] >= (prev?.[k] ?? 0));
    }
    assert(row.denied > (prev?.denied ?? 0) && row.requests > row.denied);
    if (row.kind === "personal") {
      const rewrites = row.restarted - Number(final && (header.seconds < 3600 ? i === 1 : i % 60 === 0));
      assert.equal(row.revision, 1 + rewrites);
      assert.equal(row.denied, i + 1);
      assert.equal(row.requests, 3 + 4 * (i + 1) + 2 * rewrites);
    } else {
      assert.equal(row.sqlDenials, 2 * (i + 1));
      assert.equal(row.suspensions, i + 1);
      assert.equal(row.denied, 7 * (i + 1));
      assert.equal(row.requests, 4 + 18 * (i + 1));
    }
    prev = row;
  }
  assert(prev.elapsedMs >= target && prev.restarted >= 1);
  return prev;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const entries = readFileSync(process.argv[2], "utf8").trim().split("\n").map(line => JSON.parse(line));
  console.log(JSON.stringify(verifySoak(entries, Number(process.argv[3]))));
}
