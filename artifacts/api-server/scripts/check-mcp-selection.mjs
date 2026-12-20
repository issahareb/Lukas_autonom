// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check which MCP tool Lukas gets when a server delivers more than the cover allows. occasion:
 * Higgsfield reports 81 tools, Lukas got the FIRST 12 of them — in the order in which the foreign
 * server lists them. Whether generate_video was there was a lot of stuff, so he couldn't do what was
 * asked of him because the tool wasn't in his box.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".mcp-check-"));
const out = join(dir, "tools.mjs");

const attrappe = join(dir, "attrappe.mjs");
writeFileSync(
  attrappe,
  "export const db = new Proxy({}, { get: () => () => ({}) });\n" +
    "export const memoriesTable = {}; export const goalsTable = {}; export const diaryTable = {};\n" +
    "export const logger = { warn() {}, info() {}, error() {} };\n" +
    "export const eq = () => ({});\n",
);

await build({
  entryPoints: ["src/lib/mcp-selection.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "@workspace/db": attrappe, "drizzle-orm": attrappe },
  plugins: [
    {
      name: "attrappen",
      setup(b) {
        b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: attrappe }));
      },
    },
  ],
  logLevel: "silent",
});

const { ordneMcpWerkzeuge } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

/*
 * Re-engineered: the important tools are intentionally WIDE behind, as it corresponds to reality
 * with a server with 81 inputs.
 */
const fuellstoff = Array.from({ length: 60 }, (_, i) => ({ name: `sonstiges_${i}` }));
const wichtig = [
  "get_workflow_instructions",
  "get_workflow_bundle_file",
  "generate_image",
  "generate_video",
  "models_explore",
  "show_generations",
  "show_medias",
  "jobs_wait",
  "media_import_url",
  "job_display",
  "upscale_video",
  "balance",
];
const server = [...fuellstoff, ...wichtig.map((name) => ({ name }))];

const genommen = ordneMcpWerkzeuge(server)
  .slice(0, 18)
  .map((t) => t.name);

let fehler = 0;
const muss = [
  "get_workflow_instructions",
  "get_workflow_bundle_file",
  "generate_image",
  "generate_video",
  "models_explore",
  "show_generations",
  "show_medias",
  "jobs_wait",
  "media_import_url",
  "job_display",
];
for (const name of muss) {
  if (!genommen.includes(name)) {
    console.error(`FEHLER: ${name} fehlt in der Auswahl`);
    fehler++;
  }
}

/*
 * Not cosmetics: Higgsfield's own rule is to load the workflow BEFORE a multi-stage production. When
 * get_workflow_instructions ends up behind generate_video, it’s the first thing to go under the
 * cover of a server with 81 tools — and Lukas builds six clips that together aren’t a movie without
 * ever knowing that the answer was ready.
 */
if (genommen.indexOf("get_workflow_instructions") > genommen.indexOf("generate_video")) {
  console.error("MREL: get_workflow_instructions is behind generate_video");
  fehler++;
}

// Generation must come before secondary.
if (genommen.indexOf("generate_video") > genommen.indexOf("balance")) {
  console.error("ERROR: generate_video stands behind balance");
  fehler++;
}

// Counter-test: the old logic (first N) had caught none of it.
const alt = server.slice(0, 18).map((t) => t.name);
if (muss.some((n) => alt.includes(n))) {
  console.error("ERROR: The test case is unsuitable — the old logic would have sufficed");
  fehler++;
}

// A server under the cover must not lose anything.
const klein = [{ name: "a" }, { name: "generate_image" }, { name: "b" }];
if (ordneMcpWerkzeuge(klein).length !== 3) {
  console.error("ERROR: Something gets lost with a few tools");
  fehler++;
}

if (fehler > 0) process.exit(1);
console.log(`OK — MCP-Auswahl: alle ${muss.length} wichtigen Werkzeuge kommen durch (alte Logik: 0).`);

// Keep the full MCP boundary under the same regression command.
await import("./check-mcp-images.mjs");
