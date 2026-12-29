// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check the Higgsfield model choice. Background: the studio used three old REST paths as model names
 * ("higgsfield-ai/soul/standard" etc.) that are not available in the MCP catalogue. This check notes
 * that old names are translated and never an unknown name slipped through.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".higgsfield-check-"));
const out = join(dir, "models.mjs");

await build({
  entryPoints: ["src/lib/higgsfield-models.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  logLevel: "silent",
});

const { resolveHiggsfieldModel, higgsfieldMediaType, HIGGSFIELD_MODELS } = await import(
  `file://${out}`
);
rmSync(dir, { recursive: true, force: true });

const valid = new Set([
  ...HIGGSFIELD_MODELS.image.map((m) => m.id),
  ...HIGGSFIELD_MODELS.video.map((m) => m.id),
]);

const cases = [
  // Old REST paths that were real in the code.
  ["video", "bytedance/seedance/v1/pro/image-to-video", "seedance_2_5"],
  ["video", "kling-video/v2.1/pro/image-to-video", "kling3_0"],
  ["image", "higgsfield-ai/soul/standard", "soul_2"],
  // An image model must not stop at the video.
  ["video", "higgsfield-ai/soul/standard", "seedance_2_5"],
  // Catalog IDs remain as they are.
  ["video", "seedance_2_5", "seedance_2_5"],
  ["image", "nano_banana_pro", "nano_banana_pro"],
  ["image", "marketing_studio_image", "marketing_studio_image"],
  // The unknown and the empty fall to the standard.
  ["video", "irgendwas-erfundenes", "seedance_2_5"],
  ["image", "", "soul_2"],
  ["image", null, "soul_2"],
  // Media type from the ID, not from the word "video" in the name.
  ["typ", "seedance_2_5", "video"],
  ["typ", "soul_2", "image"],
  ["typ", "bytedance/seedance/v1/pro/image-to-video", "video"],
];

let errorValue = 0;
for (const [type, models] of Object.entries(HIGGSFIELD_MODELS)) {
  for (const { id, name } of models) {
    if (!name?.trim() || higgsfieldMediaType(id) !== type || resolveHiggsfieldModel(type, id) !== id) {
      throw new Error("Invalid Studio entry: " + id);
    }
  }
}
for (const [type, input, expected] of cases) {
  const is = type === "typ" ? higgsfieldMediaType(input) : resolveHiggsfieldModel(type, input);
  if (is !== expected) {
    console.error(`FEHLER ${type} "${input}": erwartet ${expected}, war ${is}`);
    errorValue++;
  }
  if (type !== "typ" && !valid.has(is)) {
    console.error(`FEHLER "${input}" ergab die unbekannte ID ${is}`);
    errorValue++;
  }
}

if (errorValue > 0) process.exit(1);
console.log(`OK — Modellwahl: ${cases.length} Fälle korrekt.`);
