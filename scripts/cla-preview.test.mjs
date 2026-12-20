// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { preview } from "./cla-preview.mjs";
const policy = {
  repo: "demo/fiction",
  version: "demo-1",
  digest: "a".repeat(64),
};
const record = {
  ...policy,
  id: "12",
  status: "verified",
  allowsAlternativeLicensing: true,
  evidence: "fictional",
  signedAt: "2026-01-01T00:00:00Z",
};
const person = { id: "12", kind: "individual", authorityVerified: true };
const pr = {
  repo: policy.repo,
  people: [person],
  allContributorsResolved: true,
  head: "b".repeat(40),
  reviewedHead: "b".repeat(40),
};
test("only a hint, never a merge approval", () =>
  assert.deepEqual(preview(pr, [record], policy, Date.UTC(2026, 1, 1)), {
    mode: "preview",
    decision: "record-found",
    reason: "manual-legal-review-still-required",
  }));
for (const [title, patch, rows] of [
  ["no consent", {}, []],
  ["old text", {}, [{ ...record, digest: "c".repeat(64) }]],
  ["wrong repository", { repo: "another/repo" }],
  ["changed HEAD", { head: "c".repeat(40) }],
  ["unresolved co-author", { allContributorsResolved: false }],
  ["additional contributor", { people: [person, { ...person, id: "13" }] }],
  ["bot", { people: [{ ...person, kind: "bot" }] }],
  ["employment", { people: [{ ...person, kind: "corporate" }] }],
  ["authority unclear", { people: [{ ...person, authorityVerified: false }] }],
  ["missing rights", {}, [{ ...record, allowsAlternativeLicensing: false }]],
  ["ambiguous", {}, [record, record]],
  ["no proof", {}, [{ ...record, evidence: "" }]],
  ["old version", {}, [{ ...record, version: "demo-0" }]],
  ["invalid identity", { people: [{ ...person, id: null }] }],
  ["unverified", {}, [{ ...record, status: "pending" }]],
  ["empty", { people: [] }],
])
  test(title, () =>
    assert.equal(
      preview({ ...pr, ...patch }, rows ?? [record], policy).decision,
      "manual-review",
    ),
  );

for (const date of [
  "2026-02-31T00:00:00Z",
  "2099-01-01T00:00:00Z",
  "2026-02-29T00:00:00Z",
  "2026-01-01",
]) {
  test("invalid or future consent: " + date, () => {
    assert.equal(
      preview(
        pr,
        [{ ...record, signedAt: date }],
        policy,
        Date.UTC(2026, 11, 20),
      ).decision,
      "manual-review",
    );
  });
}
