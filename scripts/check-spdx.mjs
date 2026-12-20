#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Every hand-written source file carries an SPDX header, so the license of a
 * single file is clear even when it is copied out of the repo.
 *
 *   node scripts/check-spdx.mjs         check, exit 1 on missing headers
 *   node scripts/check-spdx.mjs --fix   add the header where it is missing
 *
 * Left out on purpose: generated code (orval writes its own header, see
 * lib/api-spec/orval.config.ts), components taken from shadcn/ui (MIT) and
 * code from the original project template, whose authorship is not ours to
 * restate.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const ID = "SPDX-License-Identifier: AGPL-3.0-only";
const COPYRIGHT = "SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>";

const ENDINGS = /\.(ts|tsx|mjs|cjs|js|py|sh|css)$/;
const EXCLUDED = [
  /\/generated\//,
  /\/components\/ui\//,
  /^artifacts\/[^/]+\/src\/hooks\/use-(toast|mobile)\.tsx?$/,
  /^artifacts\/[^/]+\/src\/lib\/utils\.ts$/,
  /^lib\/integrations-openai-ai\//,
  /^lib\/api-client-react\/src\/custom-fetch\.ts$/,
  /\.d\.ts$/,
];

const comment = (file) =>
  /\.(py|sh)$/.test(file)
    ? [`# ${COPYRIGHT}`, `# ${ID}`]
    : /\.css$/.test(file)
      ? [`/* ${COPYRIGHT} */`, `/* ${ID} */`]
      : [`// ${COPYRIGHT}`, `// ${ID}`];

export function sourceFiles() {
  return execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
    .split("\0")
    .filter((d) => d && ENDINGS.test(d) && !EXCLUDED.some((m) => m.test(d)));
}

export function withHeader(text, file) {
  if (text.slice(0, 600).includes("SPDX-License-Identifier:")) return text;
  const lines = text.split("\n");
  // Shebang and Python encoding lines must stay first.
  let front = 0;
  if (lines[0]?.startsWith("#!")) front = 1;
  if (/\.py$/.test(file) && /coding[:=]/.test(lines[front] ?? "")) front++;
  lines.splice(front, 0, ...comment(file));
  return lines.join("\n");
}

export { sourceFiles as dateien, withHeader as mitKopf };

const fix = process.argv.includes("--fix");
const missing = [];
for (const file of sourceFiles()) {
  const text = readFileSync(file, "utf8");
  if (text.slice(0, 600).includes("SPDX-License-Identifier:")) continue;
  if (fix) writeFileSync(file, withHeader(text, file));
  else missing.push(file);
}

if (missing.length) {
  console.error(`ERROR: ${missing.length} source files lack an SPDX header.`);
  for (const d of missing.slice(0, 30)) console.error("  " + d);
  console.error("Verify authorship and license terms before using --fix.");
  process.exit(1);
}
console.log(fix ? "Added missing SPDX headers." : "All checked source files have an SPDX header.");
