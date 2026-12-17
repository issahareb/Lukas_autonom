// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { reviewEvidence, sourceEvidence } from "./review-evidence.mjs";

const groups = Array.from({length: 6}, (_, i) =>
  sourceEvidence("search", { status: "connected",
    records: Array.from({length: 4}, (_, j) => ({
      id: i + "-" + j, body: "Quelle " + i + " " + '💡"\n'.repeat(150),
    })),
  }));
const encoded = reviewEvidence(groups);
assert.ok(encoded.length <= 6000);
const parsed = JSON.parse(encoded);
assert.equal(parsed.length, groups.length);
for (const [i, group] of parsed.entries()) {
  assert.equal(group.omitted, 1);
  assert.equal(group.records.length, 3);
  for (const [j, record] of group.records.entries()) {
    assert.equal(record.id, i + "-" + j);
    assert.ok(record.truncated && record.body.isWellFormed());
    assert.ok(record.body.startsWith("Quelle " + i + " "));
  }
}
assert.equal(reviewEvidence([]), "[]");
const short = sourceEvidence("search", {status:"connected", records:[{id:"a",body:"kurz"}]});
assert.deepEqual(JSON.parse(reviewEvidence([short])), [short]);
assert.throws(() => reviewEvidence(Array(100).fill(groups[0])), /capacity/);
console.log("PASS structured evidence, Unicode, escaped text, last source and overflow");
