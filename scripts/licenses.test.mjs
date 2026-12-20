// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { withHeader } from "./check-spdx.mjs";
import { licenseFor } from "./licenses.mjs";

const packages = JSON.parse(
  readFileSync(new URL("../package-lock.json", import.meta.url)),
).packages;
const item = (name) => packages["node_modules/" + name];
test("no automatic authorship, foreign headers and scripts remain intact", () => {
  const unknown = "export const example = 1;";
  assert.equal(withHeader(unknown, "unknown.ts"), unknown);
  for (const original of [
    "// Copyright Example",
    "// SPDX-License-Identifier: MIT",
    "// SPDX-FileCopyrightText: Other",
    "// @author Third Party",
    "/* licensed under BSD */",
  ]) {
    assert.equal(withHeader(original, "foreign.ts", true), original);
  }
  const py = "#!/usr/bin/python3\n# coding: utf-8\nprint(42)\n";
  const updated = withHeader(py, "demo.py", true);
  assert.match(
    updated,
    /^#!.*\n# coding: utf-8\n# SPDX-License-Identifier: AGPL-3.0-only/,
  );
  assert(!updated.includes("Issa"));
  assert.equal(withHeader(updated, "demo.py", true), updated);
});
test("reject unknown terms, non-registry archives and missing evidence", () => {
  const react = item("react");
  for (const license of [
    "UNKNOWN",
    undefined,
    "GPL-2.0-only",
    "MIT OR unreviewed",
    "MPL-2.0",
  ]) {
    assert.throws(() => licenseFor("react", { ...react, license }));
  }
  assert.throws(() =>
    licenseFor("react", {
      ...react,
      resolved: "https://example.org/react.tgz",
    }),
  );
  assert.throws(() => licenseFor("react", { ...react, integrity: "" }));
  assert.equal(licenseFor("ical.js", item("ical.js")), "MPL-2.0");
  assert.equal(licenseFor("ssh2", item("ssh2")), "MIT");
  assert.throws(() => licenseFor("ssh2", item("ssh2"), "tampered"));
  assert.throws(() =>
    licenseFor("ssh2", { ...item("ssh2"), integrity: react.integrity }),
  );
});
