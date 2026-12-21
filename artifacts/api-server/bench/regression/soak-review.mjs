// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Check a recorded run without starting a service or connecting to a database.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync, writeFileSync, linkSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { duration, monthSeconds, maximumSeconds, documentSources, verifyLog } from "../../../../services/enterprise/isolation-evidence.mjs";
import { root, timestamp, verifySoak } from "./soak-log.mjs";

const digest = data => createHash("sha256").update(data).digest("hex");
const tracks = ["documents", "personal", "roles"];
const read = (file, limit) => {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    assert(stat.isFile() && stat.size > 0 && stat.size <= limit, "Unexpected evidence file");
    const bytes = readFileSync(fd);
    assert.equal(bytes.length, stat.size);
    return bytes;
  } finally { closeSync(fd); }
};
const exact = (text, indent) => {
  const item = JSON.parse(text);
  assert.equal(JSON.stringify(item, null, indent) === text, true, "Expected the original record format");
  return item;
};

function documentHashes(build) {
  const identity = file => digest(readFileSync(resolve(build, "services/enterprise", file)));
  const writer = identity("isolation-evidence.mjs");
  return Object.fromEntries(documentSources(writer).map(file => [file, identity(file)]));
}

export function review(directory, minimum, build = root, { minimumOverlapSeconds = 0 } = {}) {
  const text = read(join(directory, "summary.json"), 64 << 10).toString("utf8");
  return audit(directory, text, minimum, build, minimumOverlapSeconds);
}

// A failed final check must not leave a success file for the next operator.
// The final name is created once and only after all tracks are verified.
export function seal(directory, summary, build = root) {
  const pending = join(directory, ".summary.partial");
  writeFileSync(pending, JSON.stringify(summary, null, 2) + "\n", { flag: "wx", mode: 0o600, flush: true });
  const result = audit(directory, read(pending, 64 << 10).toString("utf8"), summary.seconds, build, 0);
  linkSync(pending, join(directory, "summary.json"));
  unlinkSync(pending);
  return result;
}

function audit(directory, text, minimum, build, minimumOverlapSeconds) {
  assert(Number.isSafeInteger(minimum) && minimum >= 0);
  assert(Number.isSafeInteger(minimumOverlapSeconds) && minimumOverlapSeconds >= 0,
    "Invalid shared observation duration");
  assert(text.endsWith("\n"));
  const summary = exact(text.slice(0, -1), 2);
  assert(Number.isSafeInteger(summary.seconds) && summary.seconds >= minimum && summary.seconds <= maximumSeconds);
  assert(minimumOverlapSeconds <= summary.seconds, "Common interval exceeds the requested duration");
  const begin = timestamp(summary.started);
  const end = timestamp(summary.ended);
  assert(end >= begin + 1000 * summary.seconds, "Controller stopped before its declared observation time");
  const starts = [], finishes = [], nodes = new Set();
  const observations = {}, hashes = {};
  const formats = new Set();
  for (const kind of tracks) {
    const name = kind + ".jsonl";
    const bytes = read(join(directory, name), 32 << 20);
    hashes[name] = digest(bytes);
    assert.equal(summary.hashes[name], hashes[name], "Log digest differs for " + kind);
    const raw = bytes.toString("utf8");
    assert(raw.endsWith("\n") && Buffer.from(raw).equals(bytes), "Incomplete or invalid log");
    const lines = raw.slice(0, -1).split("\n").map(line => exact(line));
    const header = lines[0];
    assert.equal(header.seconds, summary.seconds, "Mixed durations");
    assert.match(header.node, /^v\d+\.\d+\.\d+$/);
    nodes.add(header.node);
    formats.add(header.format);
    if (header.format === 2) assert.equal(header.runId, summary.runId, "Mismatched run ID for " + kind);
    if (kind === "documents") {
      observations[kind] = verifyLog(raw, minimum, documentHashes(build));
    } else {
      observations[kind] = verifySoak(lines, minimum, kind, build);
    }
    const start = timestamp(kind === "documents" ? header.startedUtc : header.utc);
    const finish = timestamp(observations[kind].utc);
    assert(begin <= start && start <= finish && finish <= end, "Observation outside the controller interval");
    starts.push(start);
    finishes.push(finish);
  }
  assert.equal(nodes.size, 1, "Runtime versions disagree");
  assert(formats.size === 1 && (formats.has(1) ? !Object.hasOwn(summary, "runId") : formats.has(2)),
    "Mixed evidence generations");
  const overlapMs = Math.max(0, Math.min(...finishes) - Math.max(...starts));
  if (summary.seconds >= 60) assert(overlapMs > 0, "No common observation interval");
  const required = Math.max(minimumOverlapSeconds, summary.seconds >= monthSeconds ? monthSeconds : 0);
  assert(overlapMs >= required * 1000, "Insufficient common observation interval");
  assert.deepEqual(summary.hashes, hashes);
  assert.deepEqual(summary.observations, observations);
  const total = field => tracks.reduce((n, k) => n + observations[k][field], 0);
  for (const field of ["requests", "denied", "restarted"]) {
    assert.equal(summary[field], total(field), "Inconsistent total for " + field);
  }
  return {
    perTrackSeconds: summary.seconds, overlapMs, node: [...nodes][0],
    requests: total("requests"), denied: total("denied"), restarted: total("restarted"),
    summarySha256: digest(text),
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [dir, minimum, ...rest] = process.argv.slice(2);
  const build = rest[0]?.startsWith("--") ? undefined : rest.shift();
  assert(dir && minimum !== undefined && (!rest.length || (rest.length === 2 && rest[0] === "--require-common")),
    "Usage: node soak-review.mjs EVIDENCE_DIRECTORY MINIMUM_SECONDS [TRUSTED_BUILD_ROOT] [--require-common SECONDS]");
  console.log(JSON.stringify(review(dir, duration(minimum), build, { minimumOverlapSeconds: duration(rest[1]) })));
}
