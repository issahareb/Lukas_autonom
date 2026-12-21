// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { sources } from "../../../../services/enterprise/isolation-evidence.mjs";
import { buildHashes, restartSlot, soakSources, verifySoak } from "./soak-log.mjs";
import { review, seal } from "./soak-review.mjs";

const hash = text => createHash("sha256").update(text).digest("hex");
const utc = delay => new Date(Date.UTC(2026, 11, 12) + delay).toISOString();
const runId = "74ebb9bc-33eb-4263-b36d-def8365f00aa";
const header = { format: 2, runId, seconds: 60, node: process.version };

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
          : { requests: 22 + 18 * i, denied: 7 * (i + 1), sqlDenials: 2 * (i + 1), suspensions: i + 1, instanceRestarts: [i, 0] }),
      });
    }
  }
  function save(adjust = () => {}) {
    const s = { runId, started: utc(0), ended: utc(65000), seconds: 60, hashes: {}, observations: {},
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

test("a duration requirement can cover the shared observation window", t => {
  const { dir, build } = fixture(t);
  const check = minimumOverlapSeconds => review(dir, 60, build, { minimumOverlapSeconds });
  assert.equal(check(57).overlapMs, 57_000);
  for (const invalid of [58, 60, 61, -1, NaN, 0.1, "57"]) assert.throws(() => check(invalid));
});

test("separately collected observations cannot be combined, even with new checksums", t => {
  const { logs, save, verify } = fixture(t);
  logs.roles[0].runId = "515ae878-b115-4e16-b738-458814816ec0";
  save();
  assert.throws(verify, /run ID/);
});

test("new evidence binds role processes and panel code to the same build", t => {
  const { build, verify, logs } = fixture(t);
  for (const name of ["dist/enterprise-runtime.mjs", "panel.mjs", "panel-record.mjs", "identity.mjs", "actions.mjs"]) {
    assert(Object.hasOwn(logs.roles[0].hashes, "services/enterprise/" + name), name);
    assert(Object.hasOwn(logs.documents[0].sourceSha256, name), name);
  }
  writeFileSync(join(build, "services/enterprise/panel.mjs"), "changed");
  assert.throws(verify, /tested build/);
});

test("a thirty-day request with setup headroom is a valid duration, malformed limits fail closed", () => {
  const probe = value => spawnSync(process.execPath, ["--input-type=module", "-e",
    "import { seconds } from './soak-log.mjs'; process.stdout.write(String(seconds))"],
    { cwd: new URL(".", import.meta.url), env: { SOAK_SECONDS: value }, encoding: "utf8", timeout: 5000 });
  for (const value of ["0", "60", "2592600", "2678400"]) {
    const { status, stdout } = probe(value);
    assert.equal(status, 0, value);
    assert.equal(stdout, value);
  }
  for (const value of ["", " ", "1e2", "0x1", "60s", "-1", "2678401"]) assert.equal(probe(value).status, 1, value);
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

test("controlled workers cancel on a failed sibling or a disconnected controller", { timeout: 15_000 }, async t => {
  for (const disconnect of [false, true]) {
    const child = spawn(process.execPath, ["--input-type=module", "-e", [
      'import { observationSignal } from "../../../../services/enterprise/isolation-evidence.mjs";',
      'import { setTimeout as wait } from "node:timers/promises";',
      'const signal = observationSignal();',
      'process.send("ready");',
      'try { await wait(5000, undefined, { signal }); process.exitCode = 1; }',
      'catch (error) { if (error.name !== "AbortError" || !signal.aborted) throw error; }',
      'finally { process.stdout.write("closed"); }',
    ].join("\n")], {
      cwd: new URL(".", import.meta.url), env: { SOAK_RUN_ID: runId },
      stdio: ["ignore", "pipe", "inherit", "ipc"],
    });
    let text = "";
    child.stdout.on("data", data => { text += data; });
    t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill(); });
    // A manually disconnected IPC channel need not emit a subsequent
    // ChildProcess 'close'. Wait for process exit and the output separately.
    const completed = once(child, "exit");
    const drained = once(child.stdout, "end");
    const ready = await Promise.race([once(child, "message"), completed]);
    assert.equal(ready[0], "ready");
    if (disconnect) child.disconnect();
    else child.send("stop");
    assert.deepEqual(await completed, [0, null]);
    await drained;
    assert.equal(text, "closed");
  }
});

test("hourly relaunches exercise both restricted installations", t => {
  const { logs, save, verify } = fixture(t);
  const counts = [0, 0];
  for (let i = 0; i < 720; i++) counts[restartSlot(i)]++;
  assert.deepEqual(counts, [360, 360]);
  logs.roles.at(-1).instanceRestarts = [0, 1];
  save();
  assert.throws(verify, /Uneven installation/);
});

test("the success record is sealed once and never appears after a failed review", t => {
  const { dir, build, verify } = fixture(t);
  const path = join(dir, "summary.json");
  const contents = readFileSync(path, "utf8");
  const summary = JSON.parse(contents);
  assert.throws(() => seal(dir, summary, build), /EEXIST/);
  assert.equal(readFileSync(path, "utf8"), contents);
  rmSync(path);
  rmSync(join(dir, ".summary.partial"));
  assert.throws(() => seal(dir, { ...summary, requests: 9 }, build), /Inconsistent/);
  assert(!existsSync(path));
  rmSync(join(dir, ".summary.partial"));
  const result = seal(dir, summary, build);
  assert.deepEqual(result, verify());
});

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
