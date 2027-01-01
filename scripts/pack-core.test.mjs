// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildCore, portableSource } from "./pack-core.mjs";

test("portable Core blocks unreviewed host dependencies and computed imports", () => {
  for (const source of [
    'import "@workspace/db"',
    'export * from "@workspace/integrations-openai-ai"',
    'import("../usage/job")',
    'type DB = typeof import("@workspace/db")',
    'require("../../db")',
    "import(name)",
    'import "unreviewed"',
  ])
    assert.throws(() => portableSource("agent/example.ts", source));
  assert.equal(
    portableSource("agent/example.ts", 'import "./rrf"'),
    'import "./rrf.js"',
  );
});

test("portable Core contains working ESM, types, sources and notices", async (t) => {
  const dir = mkdtempSync(join(process.cwd(), ".check-core-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const pkg = buildCore(dir);
  assert.equal(pkg.license, "Apache-2.0");
  assert.doesNotMatch(JSON.stringify(pkg), /@workspace|workspace:|file:/);
  assert(pkg.dependencies["pino-pretty"]);
  for (const file of ["NOTICE", "LICENSE"])
    assert.equal(
      readFileSync(join(dir, file), "utf8"),
      readFileSync("lib/lukas-core/" + file, "utf8"),
    );
  for (const path of Object.values(pkg.exports)) {
    const module = join(dir, path);
    assert(
      existsSync(
        module.replace(/\.m?js$/, path.endsWith(".mjs") ? ".d.mts" : ".d.ts"),
      ),
    );
    await import(pathToFileURL(module).href);
  }
  assert(!existsSync(join(dir, "src/model/model-client.ts")));
  assert(!existsSync(join(dir, "src/usage/job.ts")));
  const { isCheckFollowup } = await import(
    pathToFileURL(join(dir, pkg.exports["./agent/follow-up"])).href
  );
  assert.equal(isCheckFollowup("Prüf das"), true);
  assert.equal(isCheckFollowup("Ja"), false);
  const { rrf } = await import(
    pathToFileURL(join(dir, pkg.exports["./agent/rrf"])).href
  );
  const scores = rrf([
    ["A", "B"],
    ["B", "C"],
  ]);
  assert(scores.get("B") > scores.get("A"));
});
