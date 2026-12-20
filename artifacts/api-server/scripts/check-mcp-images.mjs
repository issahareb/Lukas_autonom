// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
const dir = mkdtempSync(join(process.cwd(), ".mcp-bilder-check-"));
const out = join(dir, "entry.mjs");
try {
  await build({
    stdin: {
      contents:
        'export { mcpOutput } from "./src/lib/mcp-images"; export { nimmBilder } from "./src/lib/image-storage";',
      resolveDir: process.cwd(),
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: out,
  });
  const { mcpOutput, nimmBilder: takeImages } = await import(out);
  const png = {
    type: "image",
    mimeType: "image/png",
    data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  };
  const url = "https://example.org/mcp";
  const send = (part = png, endpoint = url, tool = "read") =>
    mcpOutput({ content: [part] }, endpoint, tool, 7);
  for (const k of [
    "LUKAS_MCP_IMAGE_TOOLS",
    "LUKAS_BROWSER_BILDER",
    "LUKAS_BROWSER_BILDER_SPERRE",
  ])
    delete process.env[k];
  assert.equal(send(), "[image]");
  process.env.LUKAS_MCP_IMAGE_TOOLS = JSON.stringify([[url, "read"]]);
  assert.equal(send(png, url, "other"), "[image]");
  assert.equal(send(png, url + "/other"), "[image]");
  assert.throws(() =>
    mcpOutput({ content: [png], isError: true }, url, "read", 7),
  );
  for (const part of [
    { ...png, mimeType: "image/jpeg" },
    // The compressed data is intact, but the IDAT checksum is invalid.
    { ...png, data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=" },
    { ...png, data: "AAA=" },
    { ...png, data: "A".repeat(3000000) },
    { ...png, mimeType: "image/svg+xml" },
  ])
    assert.equal(send(part), "[image]");
  process.env.LUKAS_BROWSER_BILDER = "aus";
  assert.equal(send(), "[image]");
  delete process.env.LUKAS_BROWSER_BILDER;
  process.env.LUKAS_BROWSER_BILDER_SPERRE = "example.org";
  assert.equal(send(), "[image]");
  assert.deepEqual(takeImages(7), []);
  delete process.env.LUKAS_BROWSER_BILDER_SPERRE;
  assert.match(send(), /Externes Bild/);
  assert.deepEqual(takeImages(8), []);
  assert.equal(takeImages(7)[0].datenUrl, "data:image/png;base64," + png.data);
  assert.deepEqual(takeImages(7), []);
  assert.equal(
    mcpOutput({ content: [png, png, png] }, url, "read", 7).split("[image]")
      .length,
    2,
  );
  assert.equal(takeImages(7).length, 2);
  console.log(
    "PASS MCP image scopes, isolation, errors, formats and size limits",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
