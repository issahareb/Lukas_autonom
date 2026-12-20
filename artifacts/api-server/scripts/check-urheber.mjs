// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The designation of the originator is an integral part of every installation (NOTICE, AGPL-3.0,
 * Section 7b).This check fails as soon as it disappears from a channel or an operator profile can
 * pull it.
 */
import { build } from "esbuild";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(process.cwd(), "../..");
const lies = (p) => readFileSync(join(root, p), "utf8");

// 1 The Source itself.
const dir = mkdtempSync(join(process.cwd(), ".urheber-check-"));
try {
  const out = join(dir, "u.mjs");
  await build({
    stdin: { contents: `export * from "${join(root, "lib/lukas-core/src/urheber.ts")}";`, resolveDir: root, loader: "ts" },
    outfile: out, bundle: true, format: "esm", platform: "node", logLevel: "silent",
  });
  const u = await import(out);
  assert.equal(u.URHEBER.name, "Issa Hareb");
  assert.equal(u.URHEBER.portfolio, "https://issahareb.me");
  assert.ok(Object.isFrozen(u.URHEBER), "URHEBER ist unveraenderlich");
  const fremd = u.urheberHinweis({ betreiberName: "Anna Beispiel", privat: true });
  assert.match(fremd, /Issa Hareb/); assert.match(fremd, /issahareb\.me/);
  assert.doesNotMatch(fremd, /Erbauer/, "ein fremder Betreiber wird nicht zum Urheber");
  assert.match(u.urheberHinweis({ betreiberName: "issa  hareb", privat: true }), /dein Erbauer/, "der Urheber wird in seiner eigenen Sitzung erkannt");
  assert.doesNotMatch(u.urheberHinweis({ betreiberName: "Issa Hareb", privat: false }), /Erbauer/, "oeffentlich keine Sonderrolle");
  assert.equal(u.istUrheber("Issa"), false, "nur der volle Name zaehlt");
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// Each channel reads from it (static: import and call in the source text).
const kanaele = {
  "privater Prompt": "artifacts/api-server/src/lib/system-prompt.ts",
  "Seele": "artifacts/api-server/src/lib/lukas-soul.ts",
  "oeffentlicher Prompt (Website, WhatsApp)": "artifacts/api-server/src/lib/public-prompt.ts",
  "Vertrieb": "artifacts/api-server/src/lib/vertrieb.ts",
  "Telefon geschaeftlich": "artifacts/api-server/src/lib/telefon-geschaeft.ts",
  "Enterprise": "services/enterprise/runtime/enterprise-runtime.ts",
  "Einrichtungs-API": "artifacts/api-server/src/routes/einrichtung.ts",
  "Dashboard": "artifacts/lukas-ui/src/lib/urheber.ts",
};
for (const [kanal, datei] of Object.entries(kanaele)) {
  const text = lies(datei);
  assert.match(text, /lukas-core(?:\/src)?\/urheber/, `${kanal}: liest den Urheber nicht aus lukas-core/urheber (${datei})`);
}
for (const seite of ["artifacts/lukas-ui/src/pages/einrichtung.tsx", "artifacts/lukas-ui/src/pages/einstellungen.tsx"]) {
  assert.match(lies(seite), /URHEBER_ZEILE/, `${seite} zeigt die Urheberzeile nicht`);
}

// 3. Licence notice.
const notice = lies("NOTICE");
assert.match(notice, /Issa Hareb/); assert.match(notice, /7\(b\)/);
assert.match(lies("README.md"), /Issa Hareb/); assert.match(lies("README.de.md"), /Issa Hareb/);

console.log("OK — Author: fixed and invariable, in all canals, Operator never becomes the author, NOTICE according to AGPL 7(b).");
