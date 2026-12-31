#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The app names tools and fields with the words of the dashboard. This writes them
 * into Swift, so there is one list and not two.
 *
 *   node apps/ios/scripts/labels.mjs          write
 *   node apps/ios/scripts/labels.mjs --check  exit 1 when the file is out of date
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const lib = fileURLToPath(new URL("../../../artifacts/lukas-ui/src/lib/", import.meta.url));
const bundle = await build({
  stdin: {
    contents: `export { TOOLS } from "./tool-labels"; export { FIELD_LABELS } from "./approval-preview"; export { EN } from "./i18n-en";`,
    resolveDir: lib, loader: "ts",
  },
  bundle: true, write: false, format: "esm", platform: "node", logLevel: "error",
});
const { TOOLS, FIELD_LABELS, EN } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);

const target = new URL("../LukasKit/Sources/LukasKit/Labels.generated.swift", import.meta.url);
const quote = (text) => JSON.stringify(text).replaceAll("\\u", "\\\\u");
const english = (text) => {
  if (!Object.hasOwn(EN, text) && !["Name", "Repository"].includes(text)) throw new Error(`No English label for "${text}"`);
  return EN[text] ?? text;
};
const forms = (list) => `.init(done: ${quote(list[0])}, running: ${quote(list[1])}, request: ${quote(list[2])})`;
const steps = ["Öffnet", "Klickt auf", "Schreibt", "Drückt", "Wählt", "Lädt hoch", "Scrollt", "Wartet auf", "Wartet, bis die Seite fertig ist", "Sieht sich die Seite weiter unten an"];

const source = `// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Written by apps/ios/scripts/labels.mjs from the labels of the dashboard. Do not edit.

extension ToolLabels {
    static let tools: [String: Entry] = [
${Object.entries(TOOLS).map(([name, tool]) => `        ${quote(name)}: .init(icon: ${quote(tool.icon)}, de: ${forms(tool.de)}, en: ${forms(tool.en)}),`).join("\n")}
    ]
    /// German label and English label of a field or a browser step.
    static let fields: [String: (de: String, en: String)] = [
${Object.entries(FIELD_LABELS).map(([name, label]) => `        ${quote(name)}: (${quote(label)}, ${quote(english(label))}),`).join("\n")}
    ]
    static let steps: [String: String] = [
${steps.map((label) => `        ${quote(label)}: ${quote(english(label))},`).join("\n")}
    ]
}
`;
if (process.argv.includes("--check")) {
  let present = "";
  try { present = readFileSync(target, "utf8"); } catch {}
  if (present !== source) {
    console.error("Labels.generated.swift is out of date. Run: node apps/ios/scripts/labels.mjs");
    process.exit(1);
  }
  console.log(`Labels: PASS (${Object.keys(TOOLS).length} tools)`);
} else {
  writeFileSync(target, source);
}
