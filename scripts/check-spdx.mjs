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

const ENDUNGEN = /\.(ts|tsx|mjs|cjs|js|py|sh|css)$/;
const AUSGENOMMEN = [
  /\/generated\//,
  /\/components\/ui\//,
  /^artifacts\/[^/]+\/src\/hooks\/use-(toast|mobile)\.tsx?$/,
  /^artifacts\/[^/]+\/src\/lib\/utils\.ts$/,
  /^lib\/integrations-openai-ai\//,
  /^lib\/api-client-react\/src\/custom-fetch\.ts$/,
  /\.d\.ts$/,
];

const kommentar = (datei) =>
  /\.(py|sh)$/.test(datei)
    ? [`# ${COPYRIGHT}`, `# ${ID}`]
    : /\.css$/.test(datei)
      ? [`/* ${COPYRIGHT} */`, `/* ${ID} */`]
      : [`// ${COPYRIGHT}`, `// ${ID}`];

export function dateien() {
  return execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
    .split("\0")
    .filter((d) => d && ENDUNGEN.test(d) && !AUSGENOMMEN.some((m) => m.test(d)));
}

export function mitKopf(text, datei) {
  if (text.slice(0, 600).includes("SPDX-License-Identifier:")) return text;
  const zeilen = text.split("\n");
  // Shebang and Python encoding lines must stay first.
  let vorne = 0;
  if (zeilen[0]?.startsWith("#!")) vorne = 1;
  if (/\.py$/.test(datei) && /coding[:=]/.test(zeilen[vorne] ?? "")) vorne++;
  zeilen.splice(vorne, 0, ...kommentar(datei));
  return zeilen.join("\n");
}

const fix = process.argv.includes("--fix");
const fehlend = [];
for (const datei of dateien()) {
  const text = readFileSync(datei, "utf8");
  if (text.slice(0, 600).includes("SPDX-License-Identifier:")) continue;
  if (fix) writeFileSync(datei, mitKopf(text, datei));
  else fehlend.push(datei);
}

if (fehlend.length) {
  console.error(`FEHLER — ${fehlend.length} Quelldatei(en) ohne SPDX-Kopf:`);
  for (const d of fehlend.slice(0, 30)) console.error("  " + d);
  console.error("Beheben mit: node scripts/check-spdx.mjs --fix");
  process.exit(1);
}
console.log(fix ? "OK — SPDX-Köpfe ergänzt." : "OK — jede handgeschriebene Quelldatei trägt ihren SPDX-Kopf.");
