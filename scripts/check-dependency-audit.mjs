// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Exercise the audit gate without accessing a registry.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "lukas-audit-"));
const script = fileURLToPath(new URL("../artifacts/api-server/scripts/check-abhaengigkeiten.mjs", import.meta.url));
try {
  writeFileSync(join(dir, "npm"), `#!/bin/sh
if [ "$3" = "--omit=dev" ]; then
  printf "%s" "$RUNTIME"
  exit "$RC"
fi
printf "%s" "$BODY"
exit "$CODE"
`, { mode: 0o700 });
  const clean = { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 };
  const make = severity => ({
    metadata: { vulnerabilities: severity ? { ...clean, [severity]: 1, total: 1 } : clean },
    vulnerabilities: severity ? { example: { severity } } : {},
  });
  let tests = 0;
  const check = (body, code, expected, strict = true, runtime = make(), runtimeCode = 0) => {
    tests++;
    const run = spawnSync(process.execPath, [script, ...(strict ? ["--strict"] : [])], {
      env: { PATH: dir, CI: "true", BODY: JSON.stringify(body), CODE: String(code),
             RUNTIME: JSON.stringify(runtime), RC: String(runtimeCode) },
      encoding: "utf8",
    });
    assert.equal(run.status, expected, run.stderr + run.stdout);
    if (expected !== 0) assert.doesNotMatch(run.stdout, /audit passed/);
  };
  check(make(), 0, 0);
  check(make("moderate"), 1, 1);
  check(make("high"), 1, 1, false);
  check({ error: "offline" }, 1, 1, false);
  check({}, 0, 1);
  check(make(), 1, 1);
  check({ ...make("critical"), vulnerabilities: {} }, 1, 1);
  check({ ...make("critical"), vulnerabilities: { example: { severity: "low" } } }, 1, 1);
  check({ ...make("high"), vulnerabilities: { example: null } }, 1, 1);
  check({ ...make(), vulnerabilities: [] }, 0, 1);
  check(make(), 0, 1, true, make("moderate"), 1);
  check(make(), 0, 1, true, { error: "offline" }, 1);
  check(make("low"), 1, 0);
  check(make("moderate"), 1, 0, false);
  console.log(`Dependency audit gate passed ${tests} fixture checks.`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
