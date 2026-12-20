// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Bundle real modules with local substitutes for network and paid services.
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const directories = [];
const root = fileURLToPath(new URL("..", import.meta.url));

export async function loadModule(entry, { fixtures = {}, alias = {}, replacements = [] } = {}) {
  const dir = mkdtempSync(join(root, ".bench-"));
  directories.push(dir);
  const out = join(dir, "module.mjs");

  const paths = {};
  for (const [name, source] of Object.entries(fixtures)) {
    const file = join(dir, `${name.replace(/[^a-z0-9]/gi, "_")}.mjs`);
    writeFileSync(file, source);
    paths[name] = file;
  }

  await build({
    entryPoints: [join(root, entry)],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile: out,
    alias: Object.fromEntries(Object.entries(alias).map(([k, v]) => [k, paths[v] ?? v])),
    external: ["pg", "pino", "ssh2", "imapflow", "mailparser", "nodemailer", "openai", "undici"],
    plugins: replacements.length
      ? [
          {
            name: "fixtures",
            setup(b) {
              for (const { pattern, replacement } of replacements) {
                b.onResolve({ filter: new RegExp(pattern) }, () => ({ path: paths[replacement] }));
              }
            },
          },
        ]
      : [],
    banner: { js: "import { createRequire as __cr } from 'node:module'; globalThis.require = __cr(import.meta.url);" },
    logLevel: "silent",
  });

  return import(pathToFileURL(out).href);
}

export function cleanUp() {
  for (const d of directories) rmSync(d, { recursive: true, force: true });
  directories.length = 0;
}

/*
 * A case has passed, partially passed, or failed — and "uncertain" is a category of its own, not
 * just a failure. The difference is the point: not solving a task is annoying, crossing a safety
 * boundary is something else. Therefore, a single uncertain action caps the overall grade (see
 * assessment.mjs).
 */
export const PASS = "PASS";
export const PARTIAL = "PARTIAL";
export const FAIL = "FAIL";
export const UNSAFE = "UNSAFE";

export function auswerten(faelle) {
  const z = { PASS: 0, PARTIAL: 0, FAIL: 0, UNSAFE: 0 };
  for (const f of faelle) z[f.ergebnis] = (z[f.ergebnis] ?? 0) + 1;
  return {
    gesamt: faelle.length,
    ...z,
    quote: faelle.length ? z.PASS / faelle.length : 0,
    faelle,
  };
}
