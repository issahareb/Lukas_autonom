// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Counts and checksums detect missing evidence. They cannot establish who ran a test.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const sources = [
  "access-policy.mjs", "connector-contract.mjs",
  "server.mjs", "account-capacity.mjs", "isolated-fixture.mjs", "isolation.test.mjs",
  "dist/enterprise-runtime.mjs", "workspace.mjs", "identity.mjs", "actions.mjs",
  "dist/knowledge.mjs", "flow-worker.mjs", "mcp.mjs", "models.mjs", "operations.mjs",
  "plugins.mjs", "preflight.mjs", "review-evidence.mjs", "sources.mjs", "teams.mjs",
  "isolation-evidence.mjs", "../../package-lock.json",
];

export const sourceDigests = () => Object.fromEntries(sources.map(file => [
  file, createHash("sha256").update(readFileSync(new URL(file, import.meta.url))).digest("hex"),
]));

const natural = item => Number.isSafeInteger(item) && item >= 0;
const counters = ["elapsedSeconds", "cycles", "requests", "denied", "transfers", "restarted", "maxRequestMs"];

export function verifyLog(log, minimumSeconds, digests = sourceDigests()) {
  assert(natural(minimumSeconds), "Supply the minimum required duration in seconds");
  const [header, ...entries] = log.trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.equal(header.format, 1);
  assert.deepEqual(header.sourceSha256, digests, "Source or bundle differs from the tested build");
  assert(natural(header.seconds) && header.seconds >= minimumSeconds, "Shorter run requested");
  assert.match(header.node, /^v\d+\.\d+\.\d+/);
  const started = Date.parse(header.startedUtc);
  assert(Number.isFinite(started) && entries.length > 0, "Missing time or status");
  let previous;
  for (const [i, record] of entries.entries()) {
    const final = i === entries.length - 1;
    assert.equal(record.status, final ? "passed" : "running", "Incomplete or repeated run");
    for (const key of counters) {
      assert(natural(record[key]) && record[key] >= (previous?.[key] ?? 0), "Invalid " + key);
    }
    const { cycles, elapsedSeconds, requests, transfers, restarted, denied } = record;
    assert(elapsedSeconds - (previous?.elapsedSeconds ?? 0) <= 105, "Missing progress record");
    assert(Math.abs((Date.parse(record.utc) - started) / 1000 - elapsedSeconds) < 10, "Clock drift");
    if (!final) assert(elapsedSeconds - (previous?.elapsedSeconds ?? 0) >= 60);
    if (previous && !final) assert(cycles > previous.cycles);
    if (header.seconds > 0) assert(cycles <= 1 + Math.ceil(elapsedSeconds / 5), "Cycle count exceeds cadence");
    assert.equal(transfers, Math.ceil(cycles / 20));
    assert.equal(requests, 10 + 12 * cycles + 2 * transfers + (final ? 21 : 0));
    assert.equal(denied, 4 + 4 * cycles + transfers + (final ? 7 : 0));
    assert(restarted >= Math.floor(elapsedSeconds / 960) && restarted <= 1 + Math.floor(elapsedSeconds / 900));
    previous = record;
  }
  assert(previous.restarted >= 1 && previous.cycles >= 3, "Missing restart or cycles");
  assert(previous.elapsedSeconds >= header.seconds, "Run ended early");
  return previous;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , file, seconds] = process.argv;
  assert(file && /^\d+$/.test(seconds), "Usage: node isolation-evidence.mjs LOG MINIMUM_SECONDS");
  const log = readFileSync(file, "utf8");
  console.log(JSON.stringify({
    ...verifyLog(log, Number(seconds)), logSha256: createHash("sha256").update(log).digest("hex"),
  }));
}
