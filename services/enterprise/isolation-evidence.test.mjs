// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Synthetic counters only. A successful process exit does not validate an incomplete log.
import assert from "node:assert/strict";
import { verifyLog } from "./isolation-evidence.mjs";

const utc = elapsed => new Date(Date.UTC(2026, 0, 1, 0, 0, elapsed)).toISOString();
const digests = { file: "test digest" };
const header = { format: 2, runId: "a88d69a0-75a1-4651-9f2d-2df1472d4d7e", node: process.version, seconds: 180, startedUtc: utc(0), sourceSha256: digests };
function sample(elapsedSeconds, cycles, final = false) {
  const transfers = Math.ceil(cycles / 20);
  return {
    status: final ? "passed" : "running", elapsedSeconds, utc: utc(elapsedSeconds),
    requests: 10 + 12 * cycles + 2 * transfers + (final ? 21 : 0),
    denied: 4 + 4 * cycles + transfers + (final ? 7 : 0),
    maxRequestMs: 200, restarted: 1, cycles, transfers,
  };
}
const [a, b, last] = [sample(60, 12), sample(121, 24), sample(181, 36, true)];
const encode = (...items) => items.map(x => JSON.stringify(x)).join("\n") + "\n";
const log = encode(header, a, b, last);
assert.deepEqual(verifyLog(log, 180, digests), last);
assert.throws(() => verifyLog(log, 86400, digests));
assert.throws(() => verifyLog(log, 180, { file: "different" }));
for (const records of [[a, b], [a, last], [b, a, last], [a, b, last, last], [a, b, sample(150, 30, true)]])
  assert.throws(() => verifyLog(encode(header, ...records), 180, digests));
for (const change of [{ requests: 0 }, { denied: last.denied - 1 }, { transfers: 3 },
                      { restarted: 0 }, { utc: utc(350) }, { cycles: 100 }])
  assert.throws(() => verifyLog(encode(header, a, b, { ...last, ...change }), 180, digests));
// Consistent sums alone cannot distinguish an active process from a long stall.
for (const records of [
  [a, sample(120, 13), sample(180, 14, true)],
  [a, b, sample(181, 24, true)],
  [a, b, { ...last, utc: utc(176).replace("Z", "+00:00") }],
  [a, { ...b, restarted: 0 }, last],
]) assert.throws(() => verifyLog(encode(header, ...records), 180, digests));
console.log("PASS isolation evidence completeness, duration, counters, timestamps and input identity");
