// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { withHeader, projectLicense } from "./check-spdx.mjs";
import { licenseFor, source } from "./licenses.mjs";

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

test("Railway and Docker builds link the exact revision and preserve custom sources", () => {
  const sha = "a".repeat(40);
  const base = "https://github.com/issahareb/Lukas_autonom/tree/";
  const railway = {
    RAILWAY_GIT_COMMIT_SHA: sha,
    RAILWAY_GIT_REPO_OWNER: "IssaHareb",
    RAILWAY_GIT_REPO_NAME: "Lukas_autonom",
    GITHUB_SHA: "c".repeat(40),
  };
  assert.equal(source(railway), base + sha);
  assert.equal(
    source({ ...railway, SOURCE_COMMIT: "b".repeat(40) }),
    base + "b".repeat(40),
  );
  const fork = { ...railway, RAILWAY_GIT_REPO_OWNER: "other" };
  assert.throws(() => source(fork), /LUKAS_SOURCE_URL/);
  const url = "https://example.org/source/v2.tar.gz";
  assert.equal(source({ ...fork, LUKAS_SOURCE_URL: url }), url);
  assert.throws(() => source({ RAILWAY_GIT_COMMIT_SHA: "bad" }));
  const strict = { LUKAS_REQUIRE_PINNED_SOURCE: "1" };
  assert.throws(() => source(strict));
  assert.equal(source({ ...strict, LUKAS_SOURCE_URL: base + sha }), base + sha);
  for (const unsafe of [
    base + "main",
    url + "?token=x",
    "https://u:p@example.org/code",
    "http://example.org/code",
  ]) {
    assert.throws(() => source({ ...strict, LUKAS_SOURCE_URL: unsafe }));
  }
});

test("Apache applies only inside the reviewed Core", () => {
  for (const file of [
    "lib/lukas-core/src/example.ts",
    "lib/lukas-core/spend.sql",
  ]) {
    assert.equal(projectLicense(file), "Apache-2.0");
    assert.match(
      withHeader("", file, true),
      /SPDX-License-Identifier: Apache-2.0/,
    );
    const foreign = "// SPDX-License-Identifier: MIT";
    assert.equal(withHeader(foreign, file, true), foreign);
  }
  for (const file of [
    "lib/lukas-core-extra/a.ts",
    "lib/lukas-core/../db/a.ts",
    "services/enterprise/a.ts",
    "lib/db/a.ts",
  ])
    assert.equal(projectLicense(file), "AGPL-3.0-only");
});
