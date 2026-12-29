#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Every hand-written source file carries an SPDX header, so the license of a
 * single file is clear even when it is copied out of the repo.
 *
 *   node scripts/check-spdx.mjs         check, exit 1 on missing headers
 *   node scripts/check-spdx.mjs --fix --owned PATH   confirm a reviewed file
 *
 * Left out on purpose: generated code (orval writes its own header, see
 * lib/api-spec/orval.config.ts), components taken from shadcn/ui (MIT) and
 * code from the original project template, whose authorship is not ours to
 * restate.
 */
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

export function projectLicense(file) {
  return file.startsWith("lib/lukas-core/") && !file.split("/").includes("..")
    ? "Apache-2.0"
    : "AGPL-3.0-only";
}
const ENDINGS = /\.(ts|tsx|mjs|cjs|js|py|sh|css|swift)$/;
const EXCLUDED = [
  /\/generated\//,
  /\/components\/ui\//,
  /^artifacts\/[^/]+\/src\/hooks\/use-(toast|mobile)\.tsx?$/,
  /^artifacts\/[^/]+\/src\/lib\/utils\.ts$/,
  /^lib\/integrations-openai-ai\//,
  /^lib\/api-client-react\/src\/custom-fetch\.ts$/,
  /\.d\.ts$/,
];

// Railway and source archives can omit Git metadata.
function archiveFiles(dir = "") {
  const files = [];
  for (const entry of readdirSync(dir || ".", { withFileTypes: true })) {
    const path = dir + entry.name;
    if (entry.isFile()) files.push(path);
    else if (
      entry.isDirectory() &&
      !entry.name.startsWith(".") &&
      ![
        "node_modules",
        "dist",
        "tmp",
        "out-tsc",
        "coverage",
        "memory-vault",
        "graphify-out",
        "ui-preview",
      ].includes(entry.name)
    )
      files.push(...archiveFiles(path + "/"));
  }
  return files;
}
export function sourceFiles() {
  const files = existsSync(".git")
    ? execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0")
    : archiveFiles();
  return files.filter(
    (d) =>
      d &&
      ((ENDINGS.test(d) && !EXCLUDED.some((m) => m.test(d))) ||
        (d.startsWith("lib/lukas-core/") && /\.(sql|mts)$/.test(d))),
  );
}
export { sourceFiles as dateien, withHeader as mitKopf };

// Only add a license line after an explicit per-file review. Never invent
// authorship or rewrite another license, copyright notice or generated header.
const header =
  /^(?:\s*(?:--|#|\/\/|\/\*|\*)\s*)SPDX-License-Identifier:\s*([^\s*]+)/m;
export function withHeader(text, file, confirmed = false) {
  if (
    !confirmed ||
    /copyright|©|SPDX-|@license|@author|all rights reserved|permission is hereby granted|licensed under|auto.?generated/i.test(
      text,
    )
  )
    return text;
  const ID = "SPDX-License-Identifier: " + projectLicense(file);
  const line = file.endsWith(".sql")
    ? "-- " + ID
    : /\.(sh|py)$/.test(file)
      ? "# " + ID
      : file.endsWith(".css")
        ? "/* " + ID + " */"
        : "// " + ID;
  const lines = text.split("\n");
  // Shebang and Python encoding lines must stay first.
  let front = 0;
  if (lines[0]?.startsWith("#!")) front = 1;
  if (/\.py$/.test(file) && /coding[:=]/.test(lines[front] ?? "")) front++;
  lines.splice(front, 0, line);
  return lines.join("\n");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [, , mode, flag, owned] = process.argv;
  const files = sourceFiles();
  if (
    mode === "--fix" &&
    (flag !== "--owned" || !files.includes(owned) || process.argv.length !== 5)
  ) {
    throw Error(
      "Review ownership first. Use --fix --owned PATH for exactly one reviewed file.",
    );
  }
  const missing = [];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    const result = withHeader(source, file, mode === "--fix" && file === owned);
    if (source !== result) writeFileSync(file, result);
    if (result.slice(0, 600).match(header)?.[1] !== projectLicense(file))
      missing.push(file);
  }
  if (missing.length) {
    console.error("Review SPDX headers manually:", missing);
    process.exitCode = 1;
  } else console.log("SPDX headers checked:", files.length);
}
