// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import { strict as assert } from "node:assert";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

test("the offline bundle loader works from a checkout with spaces, Unicode and URL delimiters", async () => {
  // Keep the temporary tree under the package so it resolves the real esbuild dependency.
  const base = fileURLToPath(new URL("../../", import.meta.url));
  const root = mkdtempSync(join(base, ".bench-test #1 Süd 100% & co-"));
  const bench = join(root, "bench");
  const entry = join(bench, "load.mjs");
  try {
    mkdirSync(bench);
    copyFileSync(new URL("../load.mjs", import.meta.url), entry);
    writeFileSync(join(root, "coffee #1.ts"), "export const message: string = 'Café';");
    const { loadModule, cleanUp } = await import(pathToFileURL(entry).href);
    try {
      assert.equal((await loadModule("coffee #1.ts")).message, "Café");
      await assert.rejects(loadModule("missing #1.ts"));
    } finally {
      cleanUp();
    }
    assert.deepEqual(readdirSync(root).sort(), ["bench", "coffee #1.ts"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
