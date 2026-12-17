// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Die Urhebernennung ist fester Bestandteil jeder Installation (NOTICE,
 * AGPL-3.0 Abschnitt 7 b). Diese Pruefung schlaegt fehl, sobald sie aus einem
 * Kanal verschwindet oder ein Betreiberprofil sie verdraengen kann.
 */
import { build } from "esbuild";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(process.cwd(), "../..");
const lies = (p) => readFileSync(join(root, p), "utf8");

// 1. Die Quelle selbst.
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

// 2. Jeder Kanal liest daraus (statisch: Import und Aufruf im Quelltext).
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

// 3. Lizenzhinweis.
const notice = lies("NOTICE");
assert.match(notice, /Issa Hareb/); assert.match(notice, /7\(b\)/);
assert.match(lies("README.md"), /Issa Hareb/); assert.match(lies("README.de.md"), /Issa Hareb/);

console.log("OK — Urheber: fest und unveraenderlich, in allen Kanaelen, Betreiber wird nie zum Urheber, NOTICE nach AGPL 7(b).");
