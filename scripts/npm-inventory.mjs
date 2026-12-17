// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

// Run after npm ci, at the root of the repository. No downloads or lifecycle scripts.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";

if (!process.argv[2]) throw Error("Provide an empty output directory");
const out = resolve(process.argv[2]);
mkdirSync(out, { recursive: true, mode: 0o700 });
const sets = [];
for (const [kind, flags] of [
  ["installed-all", []],
  ["installed-runtime", ["--omit=dev"]],
]) {
  const cmd = process.platform === "win32" ? "npm.cmd" : "npm";
  const result = spawnSync(
    cmd,
    [
      "sbom",
      "--sbom-format=cyclonedx",
      "--offline",
      "--ignore-scripts",
      ...flags,
    ],
    { encoding: "utf8", timeout: 120000, maxBuffer: 16 * 1024 * 1024 },
  );
  assert.ifError(result.error);
  assert.equal(
    result.status,
    0,
    "Could not enumerate installed npm dependencies: " + kind,
  );
  const doc = JSON.parse(result.stdout);
  assert.equal(doc.bomFormat, "CycloneDX");
  assert.ok(doc.components?.length > 0 && doc.dependencies?.length > 0);
  const inventory = new Set();
  for (const component of doc.components) {
    assert.ok(component.name && component.version && component["bom-ref"]);
    inventory.add(component.name + "@" + component.version);
  }
  // Reject userinfo and obvious private configuration before packaging.
  assert.ok(
    !/(?:https?:\/\/[^/\s"]+@|file:\/\/\/|[?&](?:access_token|token|key|password)=|-----BEGIN [A-Z ]*PRIVATE KEY)/i.test(
      result.stdout,
    ),
    "Check the inventory for credentials and local references",
  );
  sets.push({ kind, inventory, doc });
}
for (const pkg of sets[1].inventory)
  assert.ok(
    sets[0].inventory.has(pkg),
    "Runtime entry absent from all-dependency inventory",
  );
for (const { kind, doc } of sets) {
  writeFileSync(
    join(out, kind + ".cdx.json"),
    JSON.stringify(doc, null, 2) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  console.log(
    kind,
    doc.components.length,
    "npm components · CycloneDX",
    doc.specVersion,
  );
}
