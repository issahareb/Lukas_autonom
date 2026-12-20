// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Pack the final build into a single HTML file. `vite build' creates index.html plus separate JS and
 * CSS files. To send or upload as a single page, the two assets are embedded directly into the
 * markup. Google Fonts are the only external resource. Call: npm run bundle
 * --workspace=@workspace/landing-page Result: dist/landingpage.html
 */

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const distDir = path.resolve(import.meta.dirname, "..", "dist");

function findAsset(extension) {
  const dir = path.join(distDir, "assets");
  const match = readdirSync(dir).find((file) => file.endsWith(extension));
  if (!match) {
    throw new Error(`Keine ${extension}-Datei in dist/assets — erst "npm run build" ausführen.`);
  }
  return readFileSync(path.join(dir, match), "utf8");
}

const html = readFileSync(path.join(distDir, "index.html"), "utf8");
const css = findAsset(".css");
const js = findAsset(".js");

// </script> in the code would terminate the script tag prematurely.
const safeJs = js.replaceAll("</script", "<\\/script");

// Replaced by functions, not strings: strings like $& or $\' in the bundle would otherwise be
// evaluated as back references.
const bundled = html
  .replace(/<script type="module"[^>]*><\/script>/, () => `<script type="module">${safeJs}</script>`)
  .replace(/<link rel="stylesheet"[^>]*\/assets\/[^>]*>/, () => `<style>${css}</style>`);

if (bundled.includes("/assets/")) {
  throw new Error("Es sind noch Verweise auf /assets/ übrig — Einbettung unvollständig.");
}

const target = path.join(distDir, "landingpage.html");
writeFileSync(target, bundled);

const kb = Math.round(Buffer.byteLength(bundled) / 1024);
console.log(`dist/landingpage.html geschrieben (${kb} kB, eine Datei, keine Abhängigkeiten)`);
