// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
// Exercise the real CLI contract, with isolated fixtures and a fake audit executable.
// No network, models or production state. The runner itself is copied unchanged.
const dir = mkdtempSync(join(tmpdir(), "lukas-runner-contract-"));
try {
  const bench = join(dir, "a/b/bench");
  mkdirSync(join(bench, "cases"), { recursive: true });
  mkdirSync(join(dir, "bin"));
  mkdirSync(join(bench, "regression"));
  copyFileSync(resolve("bench/regression/local-only.mjs"), join(bench, "regression/local-only.mjs"));
  copyFileSync(resolve("bench/runner.mjs"), join(bench, "runner.mjs"));
  for (const helper of ["assessment.mjs", "measurements.mjs", "comparison.mjs"]) {
    const source = resolve("bench", helper);
    copyFileSync(source, join(bench, helper));
  }
  mkdirSync(join(bench, "fixtures"));
  for (const fixture of ["memory", "routing"]) writeFileSync(join(bench, "fixtures", fixture + ".json"), "[]");
  writeFileSync(join(bench, "load.mjs"), "export const cleanUp=()=>{};");
  writeFileSync(
    join(dir, "bin/npm"),
    `#!/bin/sh\nprintf '%s' '{"metadata":{"vulnerabilities":{"critical":0,"high":0,"moderate":0,"low":0}}}'\n`,
    { mode: 0o755 },
  );
  for (const result of ["PASS", "PARTIAL", "FAIL", "UNSAFE"]) {
    for (const [file, name] of [
      ["security", "Sicherheit"],
      ["memory", "Gedächtnis"],
      ["recovery", "Erholung"],
      ["loop", "Autonomie / Schleifen"],
      ["routing", "Modell-Routing"],
    ]) {
      const outcome = file === "recovery" ? result : "PASS";
      writeFileSync(
        join(bench, "cases", file + ".mjs"),
        `if (process.env.LUKAS_PROJECTS || process.env.LUKAS_PROJEKTE || process.env.FIXTURE_SECRET)
          throw Error("The offline case inherited host configuration");
        export const name=${JSON.stringify(name)};export async function lauf(){return {gesamt:1,PASS:${Number(outcome === "PASS")},PARTIAL:${Number(outcome === "PARTIAL")},FAIL:${Number(outcome === "FAIL")},UNSAFE:${Number(outcome === "UNSAFE")},faelle:[{id:'fixture',beschreibung:'Synthetic CLI result',ergebnis:${JSON.stringify(outcome)}}]};}`,
      );
    }
    const run = spawnSync(process.execPath, [join(bench, "runner.mjs"), "offline"], {
      cwd: dir,
      env: {
        ...process.env,
        LUKAS_PROJECTS: "[{}]",
        LUKAS_PROJEKTE: "[{}]",
        FIXTURE_SECRET: "synthetic",
        PATH: join(dir, "bin") + ":" + process.env.PATH,
      },
      encoding: "utf8",
    });
    assert.equal(
      run.status,
      ["FAIL", "UNSAFE"].includes(result) ? 1 : 0,
      "CLI exit status for " + result + "\n" + run.stderr,
    );
    const saved = JSON.parse(readFileSync(join(bench, "results/latest.json"), "utf8"));
    const snapshot = saved.kategorien["Erholung"];
    assert.deepEqual(snapshot.cases, [{ id: "fixture", outcome: result }]);
    assert.match(snapshot.protocolSha256, /^[a-f0-9]{64}$/);
    assert.equal(
      saved.kategorien["Technik / CI"].nichtGemessen,
      true,
      "Offline must never report an unverified clean audit",
    );
  }
  writeFileSync(
    join(bench, "cases/recovery.mjs"),
    "export const name='Erholung';export async function lauf(){return {gesamt:1,PASS:1,FAIL:0,UNSAFE:0,faelle:[]}}",
  );
  const broken = spawnSync(process.execPath, [join(bench, "runner.mjs"), "offline"], {
    cwd: dir,
    encoding: "utf8",
  });
  assert.equal(broken.status, 1, "Missing case results cannot replace the last report");
  const read = () => JSON.parse(readFileSync(join(bench, "results/latest.json"), "utf8"));
  assert.equal(read().kategorien.Erholung.UNSAFE, 1);
  writeFileSync(
    join(bench, "cases/recovery.mjs"),
    "export const name='Erholung';export async function lauf(){return {gesamt:1,PASS:1,FAIL:0,UNSAFE:0,faelle:[{id:'checked',ergebnis:'PASS'}]}}",
  );
  let previousData;
  const invoke = () =>
    spawnSync(process.execPath, [join(bench, "runner.mjs"), "offline"], { cwd: dir, encoding: "utf8" });
  for (const data of ["[]", "[1]", "[1]"]) {
    const priorData = read().kategorien["Modell-Routing"].protocolSha256;
    writeFileSync(join(bench, "fixtures", "routing.json"), data);
    const attempt = invoke();
    assert.equal(attempt.status, 0, attempt.stderr);
    const current = read().kategorien["Modell-Routing"].protocolSha256;
    assert.equal(current === priorData, previousData === data || previousData === undefined);
    previousData = data;
  }
  const record = join(dir, "trial A");
  const snapshot = () =>
    spawnSync(process.execPath, [join(bench, "runner.mjs"), "offline", "--record", record], {
      cwd: dir,
      encoding: "utf8",
    });
  const latest = read();
  const first = snapshot();
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(read(), latest, "A recorded run must leave the convenience report alone");
  const data = readFileSync(join(record, "report.json"));
  const checksum = readFileSync(join(record, "SHA256SUMS"), "utf8");
  const measurements = JSON.parse(data);
  assert.equal(measurements.kategorien.Erholung.PASS, 1);
  assert.equal(measurements.runtime.node, process.version);
  for (const name of ["report.json", "report.md"]) {
    const hash = createHash("sha256")
      .update(readFileSync(join(record, name)))
      .digest("hex");
    assert.ok(checksum.split("\n").includes(hash + "  " + name));
  }
  assert.equal(snapshot().status, 1, "Do not overwrite a completed trial");
  assert.deepEqual(readFileSync(join(record, "report.json")), data);
  assert.equal(
    spawnSync(process.execPath, [join(bench, "runner.mjs"), "offline", "--typo"], { cwd: dir }).status,
    1,
  );
  assert.deepEqual(read(), latest);
  for (const [label, raw, code, expected] of [
    ["unavailable", '{"error":"network unavailable"}', 1, "unknown"],
    [
      "contradictory status",
      '{"metadata":{"vulnerabilities":{"critical":0,"high":0,"moderate":0,"low":0}}}',
      1,
      "unknown",
    ],
    ["partial", '{"metadata":{"vulnerabilities":{"high":0}}}', 0, "unknown"],
    ["corrupt", "x", 0, "unknown"],
    ["invalid", '{"metadata":{"vulnerabilities":{"critical":0,"high":-1,"moderate":0,"low":0}}}', 0, "unknown"],
    [
      "explicit offline",
      '{"metadata":{"vulnerabilities":{"critical":0,"high":0,"moderate":0,"low":0}}}',
      0,
      "unknown",
    ],
    ["clean", '{"metadata":{"vulnerabilities":{"critical":0,"high":0,"moderate":0,"low":0}}}', 0, "pass"],
    ["reported", '{"metadata":{"vulnerabilities":{"critical":0,"high":1,"moderate":0,"low":0}}}', 1, "fail"],
  ]) {
    writeFileSync(join(dir, "bin/npm"), `#!/bin/sh\nprintf '%s' '${raw}'\nexit ${code}\n`, { mode: 0o755 });
    const run = spawnSync(process.execPath, [join(bench, "runner.mjs"), "offline"], {
      cwd: dir,
      env: {
        ...process.env,
        LUKAS_BENCH_AUDIT: "1",
        npm_config_offline: String(label === "explicit offline"),
        PATH: join(dir, "bin") + ":" + process.env.PATH,
      },
      encoding: "utf8",
    });
    assert.equal(run.status, expected === "fail" ? 1 : 0, label + " " + run.stderr);
    const report = JSON.parse(readFileSync(join(bench, "results/latest.json"), "utf8"));
    const audit = report.kategorien["Technik / CI"];
    if (expected === "unknown") {
      assert.equal(audit.nichtGemessen, true, label);
      assert.equal(audit.PASS, undefined, label);
      assert.equal(report.measuredWeight, 53, label);
      assert.match(audit.grund, /audit/i);
    } else {
      assert.equal(audit.FAIL, Number(expected === "fail"), label);
      assert.equal(report.measuredWeight, 57, label);
    }
  }
  console.log("PASS benchmark CLI: result status and missing or invalid audit evidence. No external services.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
