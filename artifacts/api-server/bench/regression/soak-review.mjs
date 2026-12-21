// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Check a recorded run without starting a service or connecting to a database.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { sources, verifyLog } from "../../../../services/enterprise/isolation-evidence.mjs";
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

// Tree 082af846 recorded the same counters before the two connector files
// joined the list. Only its exact writer can use the earlier file set.
const priorWriter = "e12f69cc4ff8b3bcd217a4bfc35751a3a0fd4fb24123de53bd62ce15ef8b3c89";
function documentSources(build) {
  const writer = readFileSync(resolve(build, "services/enterprise/isolation-evidence.mjs"));
  return digest(writer) === priorWriter
    ? sources.filter(name => !["access-policy.mjs", "connector-contract.mjs"].includes(name))
    : sources;
}

export function review(directory, minimum, build = root) {
  assert(Number.isSafeInteger(minimum) && minimum >= 0);
  const text = read(join(directory, "summary.json"), 64 << 10).toString("utf8");
  assert(text.endsWith("\n"));
  const summary = exact(text.slice(0, -1), 2);
  assert(Number.isSafeInteger(summary.seconds) && summary.seconds >= minimum);
  const begin = timestamp(summary.started);
  const end = timestamp(summary.ended);
  assert(end >= begin + 1000 * summary.seconds, "Controller stopped before its declared observation time");
  const starts = [], finishes = [], nodes = new Set();
  const observations = {}, hashes = {};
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
    if (kind === "documents") {
      const expected = Object.fromEntries(documentSources(build).map(file => [
        file, digest(readFileSync(resolve(build, "services/enterprise", file))),
      ]));
      observations[kind] = verifyLog(raw, minimum, expected);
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
  const overlapMs = Math.max(0, Math.min(...finishes) - Math.max(...starts));
  if (summary.seconds >= 60) assert(overlapMs > 0, "No common observation interval");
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
  const [, , dir, minimum, build] = process.argv;
  assert(dir && /^\d+$/.test(minimum) && process.argv.length <= 5,
    "Usage: node soak-review.mjs EVIDENCE_DIRECTORY MINIMUM_SECONDS [TRUSTED_BUILD_ROOT]");
  console.log(JSON.stringify(review(dir, Number(minimum), build)));
}
