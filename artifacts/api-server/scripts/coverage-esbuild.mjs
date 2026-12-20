// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Hulls around esbuild, used by Cover-preload.mjs. The checks bubble the server code into disposable
 * files with esbuild and delete them at the end. Coverage requires both: a sourcemap pointing to
 * src/... and the file itself when c8 evaluates later. This is why esbuild.build is wrapped: force
 * sourcemap inline, copy the result immediately and make the source paths absolutely in it (relative
 * to the disposabler they would be wrong after copying).
 */
import * as echt from "esbuild";
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve, basename } from "node:path";

export * from "esbuild";
export default echt.default ?? echt;

const storage = process.env.LUKAS_ABDECKUNG_ABLAGE;
if (storage) mkdirSync(storage, { recursive: true });

export async function build(opts) {
  if (!storage) return echt.build(opts);
  const result = await echt.build({ ...opts, sourcemap: "inline", sourcesContent: false, metafile: true });
  // outfile and outdir alike: the metafile names every written file.
  const basis = opts.absWorkingDir ?? process.cwd();
  for (const output of Object.keys(result.metafile?.outputs ?? {})) {
    const file = resolve(basis, output);
    if (/\.(m?js|cjs)$/.test(file) && existsSync(file)) save(file);
  }
  return result;
}

let counter = 0;
function save(file) {
  const goal = join(storage, `${process.pid}-${counter++}-${basename(file)}`);
  copyFileSync(file, goal);
  const text = readFileSync(goal, "utf8");
  const marker = "//# sourceMappingURL=data:application/json;base64,";
  const i = text.lastIndexOf(marker);
  if (i >= 0) {
    const card = JSON.parse(Buffer.from(text.slice(i + marker.length).trim(), "base64").toString("utf8"));
    card.sources = card.sources.map((s) => resolve(dirname(file), s));
    delete card.sourceRoot;
    writeFileSync(goal, text.slice(0, i) + marker + Buffer.from(JSON.stringify(card)).toString("base64") + "\n");
  }
  appendFileSync(join(storage, "zuordnung.jsonl"), JSON.stringify({ von: file, nach: goal }) + "\n");
}
