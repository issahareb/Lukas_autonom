// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Counts and checksums detect missing evidence. They cannot establish who ran a test.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const monthSeconds = 30 * 86400;
export const maximumSeconds = 31 * 86400;
export function duration(value = "0") {
  assert(typeof value === "string" && /^(0|[1-9][0-9]{0,6})$/.test(value) && Number(value) <= maximumSeconds,
    "Supply a whole number of seconds from 0 to 2678400");
  return Number(value);
}

export function checkedId(value) {
  assert(typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value),
    "Missing or invalid run ID");
  return value;
}

export const runHeader = () => ({ format: 2, runId: checkedId(process.env.SOAK_RUN_ID ?? randomUUID()) });

// Controlled tracks are separate processes. Stop at a safe boundary so
// their finally blocks can stop local servers and remove temporary data.
export function observationSignal() {
  const interruption = new AbortController();
  if (process.channel && process.env.SOAK_RUN_ID) {
    const stop = () => interruption.abort(new Error("Endurance check interrupted"));
    process.on("message", data => { if (data === "stop") stop(); });
    process.once("disconnect", stop);
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    process.channel?.unref();
  }
  return interruption.signal;
}

export function timestamp(utc) {
  assert.equal(typeof utc, "string");
  const millis = Date.parse(utc);
  assert(Number.isFinite(millis) && new Date(millis).toISOString() === utc, "Invalid UTC observation");
  return millis;
}

// Old captures omit newer files. Select those sets only by hashing the
// reviewer-supplied writer, never by trusting a version in submitted JSON.
const earlyWriter = "e12f69cc4ff8b3bcd217a4bfc35751a3a0fd4fb24123de53bd62ce15ef8b3c89";
const beforePanel = "f0725bfd64b7380f13770c59dd176038f4a0a384fd4115336b3d11657879cfd8";
const priorSources = [
  "access-policy.mjs", "connector-contract.mjs",
  "server.mjs", "account-capacity.mjs", "isolated-fixture.mjs", "isolation.test.mjs",
  "dist/enterprise-runtime.mjs", "workspace.mjs", "identity.mjs", "actions.mjs",
  "dist/knowledge.mjs", "flow-worker.mjs", "mcp.mjs", "models.mjs", "operations.mjs",
  "plugins.mjs", "preflight.mjs", "review-evidence.mjs", "sources.mjs", "teams.mjs",
  "isolation-evidence.mjs", "../../package-lock.json",
];

export const sources = [...priorSources, "panel.mjs", "panel-record.mjs"];
export function documentSources(writer) {
  if (writer === earlyWriter) return priorSources.slice(2);
  return writer === beforePanel ? priorSources : sources;
}

export const sourceDigests = () => Object.fromEntries(sources.map(file => [
  file, createHash("sha256").update(readFileSync(new URL(file, import.meta.url))).digest("hex"),
]));

const natural = item => Number.isSafeInteger(item) && item >= 0;
const counters = ["elapsedSeconds", "cycles", "requests", "denied", "transfers", "restarted", "maxRequestMs"];

export function verifyLog(log, minimumSeconds, digests = sourceDigests()) {
  assert(natural(minimumSeconds), "Supply the minimum required duration in seconds");
  const [header, ...entries] = log.trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.deepEqual(header.sourceSha256, digests, "Source or bundle differs from the tested build");
  const current = documentSources(digests["isolation-evidence.mjs"]) === sources;
  assert.equal(header.format, current ? 2 : 1);
  if (current) checkedId(header.runId);
  assert(natural(header.seconds) && header.seconds >= minimumSeconds &&
    header.seconds <= (current ? maximumSeconds : 7 * 86400), "Unexpected observation duration");
  assert.match(header.node, /^v\d+\.\d+\.\d+$/);
  const started = timestamp(header.startedUtc);
  assert(Number.isFinite(started) && entries.length > 0, "Missing time or status");
  let previous;
  for (const [i, record] of entries.entries()) {
    const final = i === entries.length - 1;
    assert.equal(record.status, final ? "passed" : "running", "Incomplete or repeated run");
    for (const key of counters) {
      assert(natural(record[key]) && record[key] >= (previous?.[key] ?? 0), "Invalid " + key);
    }
    const { cycles, elapsedSeconds, requests, transfers, restarted, denied } = record;
    const span = elapsedSeconds - (previous?.elapsedSeconds ?? 0);
    const progress = cycles - (previous?.cycles ?? 0);
    const now = timestamp(record.utc);
    assert(span <= 105 && (final || span >= 60), "Missing or extra progress record");
    assert(now >= (previous ? timestamp(previous.utc) : started) && Math.abs((now - started) / 1000 - elapsedSeconds) < 10,
      "Clock drift");
    if (header.seconds > 0) {
      // The writer waits five seconds between checks. Allow room for setup,
      // restarts and the final close, but reject stalled or invented intervals.
      const grace = (previous ? 0 : 30) + (final ? 10 : 0);
      assert(progress >= Math.floor((span - grace) / 10) && (final || progress > 0), "No sustained activity");
      assert(progress <= 1 + Math.ceil((span + 1) / 5) && cycles <= 1 + Math.ceil(elapsedSeconds / 5),
        "Cycle count exceeds cadence");
    }
    assert(restarted - (previous?.restarted ?? 0) <= 1 && (cycles < 2 || restarted >= 1), "Restart cadence");
    assert.equal(transfers, Math.ceil(cycles / 20));
    assert.equal(requests, 10 + 12 * cycles + 2 * transfers + (final ? 21 : 0));
    assert.equal(denied, 4 + 4 * cycles + transfers + (final ? 7 : 0));
    assert(restarted >= Math.floor(elapsedSeconds / 960) && restarted <= 1 + Math.floor(elapsedSeconds / 900));
    previous = record;
  }
  assert(previous.restarted >= 1 && previous.cycles >= 3, "Missing restart or cycles");
  assert(previous.elapsedSeconds >= header.seconds, "Run ended early");
  assert(previous.elapsedSeconds <= header.seconds + 105, "Final record arrived too late");
  return previous;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , file, seconds] = process.argv;
  assert(file && /^\d+$/.test(seconds), "Usage: node isolation-evidence.mjs LOG MINIMUM_SECONDS");
  const log = readFileSync(file, "utf8");
  console.log(JSON.stringify({
    ...verifyLog(log, duration(seconds)), logSha256: createHash("sha256").update(log).digest("hex"),
  }));
}
