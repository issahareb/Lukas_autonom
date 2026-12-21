// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Produce one ESM file. The standalone runner records usage in result.json
// and usage.jsonl. It must not depend on a populated application database.
import { build } from "esbuild";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(import.meta.url);
const directory = dirname(script);
const database = `
const query = async () => ({ rows: [], rowCount: 0 });
export const pool = { query, connect: async () => ({ query, release() {} }), on() {}, end: async () => {} };
const chain = new Proxy(function () {}, { get: (_, k) => k === "then" ? undefined : chain, apply: () => chain });
export const db = chain;
export const memoriesTable = {}, goalsTable = {}, diaryTable = {}, approvals = {};
export const episodesTable = {}, claimsTable = {}, dailyCostsTable = {}, messages = {}, conversations = {};
export default {};
`;
const logger = String.raw`
const log = (level) => (...args) => {
  if (process.env.LUKAS_CODER_LOG) {
    process.stderr.write(level + " " + args.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" ") + "\n");
  }
};
export const logger = { info: log("INFO"), warn: log("WARN"), error: log("ERROR"), debug() {}, child() { return logger; } };
export default logger;
`;

export async function buildCoder() {
  const { outputFiles } = await build({
    entryPoints: [join(directory, "../../src/bench/swe-coder.ts")],
    bundle: true, platform: "node", format: "esm", target: "node20", write: false,
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    plugins: [{
      name: "standalone",
      setup(builder) {
        builder.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: "database", namespace: "standalone" }));
        builder.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: "logger", namespace: "standalone" }));
        builder.onLoad({ filter: /^database$/, namespace: "standalone" }, () => ({ contents: database }));
        builder.onLoad({ filter: /^logger$/, namespace: "standalone" }, () => ({ contents: logger }));
      },
    }],
    logLevel: "warning",
  });
  if (outputFiles.length !== 1 || !outputFiles[0].contents.length) throw Error("Expected one standalone coder bundle");
  return outputFiles[0].contents;
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === script) {
  const contents = await buildCoder();
  const dist = join(directory, "dist");
  mkdirSync(dist, { recursive: true });
  const output = join(dist, "lukas-coder.mjs");
  // A concurrent installer must only see a complete bundle.
  const staging = mkdtempSync(join(dist, ".build-"));
  try {
    const file = join(staging, "lukas-coder.mjs");
    writeFileSync(file, contents, { flag: "wx" });
    renameSync(file, output);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  console.log("Built", output);
}
