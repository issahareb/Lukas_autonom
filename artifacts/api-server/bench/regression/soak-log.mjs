// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Append-only observations for local access and restart rehearsals.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { duration, runHeader, checkedId, maximumSeconds, observationSignal, timestamp, sources }
  from "../../../../services/enterprise/isolation-evidence.mjs";
export { timestamp };

export const seconds = duration(process.env.SOAK_SECONDS);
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

const prefix = "artifacts/api-server/bench/regression/";
const writer = prefix + "soak-log.mjs";
const priorWriters = new Set([
  "2575980c06ef531ff0f49e18f37361432711627b46f35cea14b8e9c4b2f04d9b",
  "41c4446fc85f40bccc0e39e1fb6e64a4c1709a3c8977becbc9045485bf5eee3b",
]);
const digest = file => createHash("sha256").update(readFileSync(file)).digest("hex");

export function soakSources(kind, legacy = false) {
  assert(Object.hasOwn(inputs, kind), "Unknown endurance track");
  const files = [...inputs[kind], writer, "package-lock.json"];
  if (legacy) return files;
  files.push(...["soak.mjs", "soak-capacity.mjs", "soak-review.mjs", "postgres.mjs"].map(name => prefix + name));
  const service = kind === "roles" ? sources : ["isolation-evidence.mjs"];
  for (const file of service) if (!file.startsWith("../")) files.push("services/enterprise/" + file);
  return [...new Set(files)];
}

export function buildHashes(kind, build = root) {
  const prior = priorWriters.has(digest(resolve(build, writer)));
  return Object.fromEntries(soakSources(kind, prior).map(name => [name, digest(resolve(build, name))]));
}

// Every hourly restart used to coincide with an even minute index, so
// the same installation restarted every time. Count restarts independently.
export const restartSlot = previousRestarts => previousRestarts % 2;

export function observe(kind) {
  const signal = observationSignal();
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
      signal.throwIfAborted();
      emit({ ...runHeader(), seconds, node: process.version, hashes });
      const start = performance.now();
      const elapsed = () => Math.floor(performance.now() - start);
      // A short invocation exercises a complete restart cycle. Timed runs
      // use one-minute absolute deadlines, without accumulating request drift.
      const period = seconds === 0 ? 1 : 60_000;
      const count = seconds === 0 ? 2 : Math.max(1, Math.ceil(seconds / 60));
      for (let i = 0; i <= count; i++) {
        const deadline = seconds === 0 ? i : Math.min(i * period, seconds * 1000);
        while (elapsed() < deadline) await wait(Math.max(1, deadline - elapsed()), undefined, { signal });
        signal.throwIfAborted();
        const restart = i > 0 && (seconds < 3600 ? i === 1 : i % 60 === 0);
        const metrics = await tick(i, restart, i === count);
        if (restart) stats.restarted++;
        stats.cycles++;
        if (i === count) {
          await finish();
          assert.deepEqual(inspect(), hashes, "Build changed during observation");
        }
        signal.throwIfAborted();
        assert(elapsed() - deadline < 50_000, "Missed scheduled check");
        emit({ ...stats, ...metrics, elapsedMs: elapsed(), status: i === count ? "passed" : "running" });
      }
    },
  };
}

export function verifySoak(records, minimum, kind = records[0]?.kind, build = root) {
  const [header, ...samples] = records;
  assert(Number.isSafeInteger(minimum) && minimum >= 0);
  const expected = buildHashes(kind, build);
  const legacy = priorWriters.has(expected[writer]);
  assert(header.kind === kind && header.format === (legacy ? 1 : 2), "Wrong endurance track or format");
  if (!legacy) checkedId(header.runId);
  assert.match(header.node, /^v\d+\.\d+\.\d+$/);
  assert.deepEqual(header.hashes, expected, "Source or bundle differs from the tested build");
  const start = timestamp(header.utc);
  assert(Number.isSafeInteger(header.seconds) && header.seconds >= minimum && header.seconds <= (legacy ? 7 * 86400 : maximumSeconds));
  const target = header.seconds * 1000;
  assert.equal(samples.length, 1 + (target ? Math.ceil(target / 60_000) : 2));
  let prev;
  for (const [i, row] of samples.entries()) {
    const final = i === samples.length - 1;
    const due = Math.min(i * 60_000, target);
    assert.equal(row.kind, header.kind);
    assert.equal(row.cycles, i + 1);
    assert.equal(row.status, final ? "passed" : "running");
    assert(row.elapsedMs >= due && row.elapsedMs < due + 50_000);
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
      if (!legacy) {
        assert.deepEqual(row.instanceRestarts, [Math.ceil(row.restarted / 2), Math.floor(row.restarted / 2)],
          "Uneven installation restarts");
      }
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
  assert(process.argv.length === 4, "Supply the log and minimum duration");
  const entries = readFileSync(process.argv[2], "utf8").trim().split("\n").map(line => JSON.parse(line));
  console.log(JSON.stringify(verifySoak(entries, duration(process.argv[3]))));
}
