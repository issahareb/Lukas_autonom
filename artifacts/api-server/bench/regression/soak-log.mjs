// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Append-only observations for local access and restart rehearsals.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";

export const seconds = Number(process.env.SOAK_SECONDS ?? 0);
assert(Number.isSafeInteger(seconds) && seconds >= 0 && seconds <= 7 * 86400);
export const root = fileURLToPath(new URL("../../../../", import.meta.url));

// Only read known paths from a reviewer-selected build. No path in an input
// log controls which files are opened, even when verifying a historical run.
const inputs = {
  personal: [
    "artifacts/api-server/bench/regression/personal-soak.mjs", "artifacts/api-server/dist/index.mjs",
    "scripts/start-local.mjs", "lib/db/pglite.mjs", "lib/db/deploy.mjs",
  ],
  roles: [
    "artifacts/api-server/bench/regression/role-soak.mjs", "artifacts/api-server/bench/regression/postgres.mjs",
    "services/enterprise/server.mjs", "services/enterprise/isolated-fixture.mjs", "services/enterprise/access-policy.mjs",
  ],
};

export function soakSources(kind) {
  assert(Object.hasOwn(inputs, kind), "Unknown endurance track");
  return [...inputs[kind], "artifacts/api-server/bench/regression/soak-log.mjs", "package-lock.json"];
}

export function buildHashes(kind, build = root) {
  return Object.fromEntries(soakSources(kind).map(name => [
    name, createHash("sha256").update(readFileSync(resolve(build, name))).digest("hex"),
  ]));
}

export function observe(kind) {
  const inspect = () => buildHashes(kind);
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

export function timestamp(utc) {
  assert.equal(typeof utc, "string");
  const millis = Date.parse(utc);
  assert(Number.isFinite(millis) && new Date(millis).toISOString() === utc, "Invalid UTC observation");
  return millis;
}

export function verifySoak(records, minimum, kind = records[0]?.kind, build = root) {
  const [header, ...samples] = records;
  assert(Number.isSafeInteger(minimum) && minimum >= 0);
  assert(header.kind === kind && header.format === 1, "Wrong endurance track or format");
  assert.match(header.node, /^v\d+\.\d+\.\d+$/);
  assert.deepEqual(header.hashes, buildHashes(kind, build), "Source or bundle differs from the tested build");
  const start = timestamp(header.utc);
  assert(Number.isSafeInteger(header.seconds) && header.seconds >= minimum && header.seconds <= 7 * 86400);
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
    const observed = timestamp(row.utc);
    assert(observed >= (prev ? timestamp(prev.utc) : start) && Math.abs(observed - start - row.elapsedMs) < 10_000);
    assert.equal(row.restarted, header.seconds < 3600 ? Math.min(i, 1) : Math.floor(i / 60));
    for (const k of ["requests", "denied", "maxRequestMs", "elapsedMs"]) {
      assert(Number.isSafeInteger(row[k]) && row[k] >= (prev?.[k] ?? 0));
    }
    assert(row.denied > (prev?.denied ?? 0) && row.requests > row.denied);
    if (row.kind === "personal") {
      const booted = i === 0 || row.restarted > prev.restarted;
      assert(Number.isSafeInteger(row.bootMs) && (booted ? row.bootMs > 0 : row.bootMs === 0), "Invalid boot duration");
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
