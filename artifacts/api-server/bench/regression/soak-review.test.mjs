// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { sources } from "../../../../services/enterprise/isolation-evidence.mjs";
import { buildHashes, soakSources, verifySoak } from "./soak-log.mjs";
import { review } from "./soak-review.mjs";

const hash = text => createHash("sha256").update(text).digest("hex");
const utc = delay => new Date(Date.UTC(2026, 11, 12) + delay).toISOString();
const header = { format: 1, seconds: 60, node: process.version };

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "review test # ü "));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const build = join(dir, "build");
  function file(path) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "fixture");
  }
  for (const name of sources) file(resolve(build, "services/enterprise", name));
  const logs = {
    documents: [
      { ...header, startedUtc: utc(1000), sourceSha256: Object.fromEntries(sources.map(n => [n, hash("fixture")])) },
      { utc: utc(61000), elapsedSeconds: 60, requests: 177, denied: 60, transfers: 1, restarted: 1,
        cycles: 12, maxRequestMs: 11, status: "passed" },
    ],
  };
  for (const kind of ["personal", "roles"]) {
    for (const name of soakSources(kind)) file(join(build, name));
    const offset = kind === "personal" ? 4000 : 2000;
    logs[kind] = [{ ...header, kind, utc: utc(offset), hashes: buildHashes(kind, build) }];
    for (const i of [0, 1]) {
      const elapsedMs = 60_000 * i + 180;
      logs[kind].push({ kind, utc: utc(offset + elapsedMs), elapsedMs, maxRequestMs: 10,
        status: i ? "passed" : "running", cycles: i + 1, restarted: i,
        ...(kind === "personal"
          ? { requests: 7 + 4 * i, denied: i + 1, revision: 1, bootMs: 100 }
          : { requests: 22 + 18 * i, denied: 7 * (i + 1), sqlDenials: 2 * (i + 1), suspensions: i + 1 }),
      });
    }
  }
  function save(adjust = () => {}) {
    const s = { started: utc(0), ended: utc(65000), seconds: 60, hashes: {}, observations: {},
      requests: 228, denied: 76, restarted: 3 };
    for (const [track, lines] of Object.entries(logs)) {
      const content = lines.map(x => JSON.stringify(x) + "\n").join("");
      const name = track + ".jsonl";
      s.hashes[name] = hash(content);
      s.observations[track] = { ...lines.at(-1) };
      writeFileSync(join(dir, name), content);
    }
    adjust(s);
    writeFileSync(join(dir, "summary.json"), JSON.stringify(s, null, 2) + "\n");
  }
  save();
  return { dir, logs, build, save, verify: () => review(dir, 60, build) };
}

test("reports the observed common window separately from the per-track duration", t => {
  const { dir, build, verify } = fixture(t);
  const observed = verify();
  assert.equal(observed.perTrackSeconds, 60);
  assert.equal(observed.overlapMs, 57_000);
  assert.equal(observed.requests, 228);
  assert.equal(observed.denied, 76);
  assert.throws(() => review(dir, 61, build));
});

for (const kind of ["personal", "roles"]) {
  test(kind + " is bound to the exact trusted build, track, counters and clock", t => {
    const { logs, build } = fixture(t);
    const check = (entries, track = kind) => verifySoak(entries, 60, track, build);
    check(logs[kind]);
    assert.throws(() => check(logs[kind], kind === "personal" ? "roles" : "personal"));
    for (const change of [
      ([h]) => { h.hashes["package-lock.json"] = "a".repeat(64); },
      ([h]) => { delete h.hashes["package-lock.json"]; },
      ([h]) => { h.hashes["../../unknown"] = "c".repeat(64); },
      ([h]) => { h.node = "unknown"; },
      ([, r]) => { r.utc = r.utc.replace("Z", "+00:00"); },
      ([, r]) => { delete r[kind === "personal" ? "bootMs" : "sqlDenials"]; },
      ([, , r]) => { r.denied++; },
      ([, , r]) => { r.restarted = 0; },
    ]) {
      const lines = structuredClone(logs[kind]);
      change(lines);
      assert.throws(() => check(lines));
    }
  });
}

test("a recomputed summary cannot hide a disjoint interval or mixed runtimes", t => {
  const { logs, save, verify } = fixture(t);
  logs.roles[0].node = "v7.0.0";
  save();
  assert.throws(verify, /Runtime versions/);
  logs.roles[0].node = process.version;
  for (const row of logs.roles) row.utc = utc(70_000 + (row.elapsedMs ?? 0));
  save(s => { s.ended = utc(131_000); });
  assert.throws(verify, /common observation/);
});

test("refuses a rewritten header, stale build, partial log and inconsistent totals", t => {
  const { dir, logs, build, save, verify } = fixture(t);
  for (const change of [
    s => { s.denied--; },
    s => { s.requests++; },
    s => { s.restarted++; },
    s => { s.observations.roles.requests++; },
    s => { s.started = utc(1700); },
    s => { s.hashes["personal.jsonl"] = "a".repeat(64); },
  ]) {
    save(change);
    assert.throws(verify);
  }
  save();
  writeFileSync(join(dir, "roles.jsonl"), "\n");
  assert.throws(verify, /digest/);
  const src = logs.documents[0].sourceSha256;
  delete src["connector-contract.mjs"];
  save();
  assert.throws(verify, /tested build/);
  src["connector-contract.mjs"] = hash("fixture");
  save();
  verify();
  writeFileSync(join(build, "artifacts/api-server/dist/index.mjs"), "changed");
  assert.throws(verify, /tested build/);
});
