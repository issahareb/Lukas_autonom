// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import esbuildPluginPino from "esbuild-plugin-pino";
import { inventory } from "../../scripts/licenses.mjs";

// The pino plugin looks its files up with `require`.
globalThis.require = createRequire(import.meta.url);
export const service = path.dirname(fileURLToPath(import.meta.url));

/** One bundle, for the service and for its tests. */
export const bundle = (options) => build({
  loader: { ".py": "text" },
  platform: "node", format: "esm", bundle: true, outExtension: { ".js": ".mjs" }, sourcemap: "linked", logLevel: "warning",
  // These load parts of themselves at run time and break inside a bundle.
  external: ["*.node", "undici", "nodemailer", "imapflow", "pg-native", "zod", "zod/*", "ssh2", "ws", "playwright"],
  plugins: [esbuildPluginPino({ transports: ["pino-pretty"] })],
  banner: { js: `import { createRequire as __req } from "node:module";
import __path from "node:path";
import __url from "node:url";
globalThis.require = __req(import.meta.url);
globalThis.__filename = __url.fileURLToPath(import.meta.url);
globalThis.__dirname = __path.dirname(globalThis.__filename);` },
  ...options,
});

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outdir = path.join(service, "dist");
  await rm(outdir, { recursive: true, force: true });
  await bundle({ entryPoints: { server: path.join(service, "src/server.ts"), vault: path.join(service, "src/vault-node.ts") }, outdir });
  await writeFile(path.join(outdir, "licenses.txt"), inventory());
}
