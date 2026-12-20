// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "lukas-prompt-pruefung-"));
const stub = join(dir, "stubs.mjs");
writeFileSync(stub, [
  'export const logger = { info(){}, warn(){}, error(){}, debug(){} };',
  'export const BILD_MARKE = "LUKAS_TEST_BILD";',
].join("\n"));

let checks = 0;
function pruefe(name, value) {
  assert.ok(value, name);
  checks++;
}

try {
  await build({
    entryPoints: ["src/lib/lukas-soul.ts", "src/lib/lukas-prompt-selection.ts", "src/lib/ai/context-window.ts"],
    outdir: dir, entryNames: "[name]", bundle: true, format: "esm", platform: "node",
    outExtension: { ".js": ".mjs" },
    plugins: [{
      name: "isolierte-pruefung",
      setup(b) {
        b.onResolve({ filter: /(?:logger|image-storage)$/ }, () => ({ path: stub }));
      },
    }],
    logLevel: "silent",
  });

  const { LUKAS_SOUL } = await import(pathToFileURL(join(dir, "lukas-soul.mjs")));
  const { waehleLukasPrompt } = await import(pathToFileURL(join(dir, "lukas-prompt-selection.mjs")));
  const { fitLukasContext } = await import(pathToFileURL(join(dir, "context-window.mjs")));

  const normal = waehleLukasPrompt("Hallo, wie geht es dir?");
  pruefe("short question without expensive special modules", normal.module.length === 0);
  pruefe("Core at least 55 percent kuerzer", normal.stabil.length < LUKAS_SOUL.length * 0.45);
  pruefe("Personality is maintained", normal.stabil.includes("## CHARACTER"));
  pruefe("Autonomy is maintained", normal.stabil.includes("## DU HANDELST"));
  pruefe("Permits remain", normal.stabil.includes("## FREIGABEN"));
  pruefe("Limits on third-party content are maintained", normal.stabil.includes("## POST VON FREMDEN"));
  pruefe("Data protection and access rules are maintained", normal.stabil.includes("## {{BETREIBER_GROSS}}S ZUGÄNGE"));
  pruefe("Thoughts and rules of feeling are preserved", normal.stabil.includes("## EMOTIONALE REALITÄT"));
  pruefe("No unneeded GitHub tool rules", !normal.stabil.includes("- github_read_path:"));
  pruefe("No unneedy telephone rules", !normal.stabil.includes("- telefon_kontakte:"));

  const code = waehleLukasPrompt("Implementiere einen Bugfix in meinem TypeScript Repo");
  pruefe("Code module selected", code.module.includes("code"));
  pruefe("Complete code paths in the module", code.dynamisch.includes("- github_read_path:"));
  pruefe("Sandbox and host instructions in the module", code.dynamisch.includes("execute_command"));
  pruefe("No telephone text in code tasks", !code.dynamisch.includes("- telefon_kontakte:"));

  const telefon = waehleLukasPrompt("Rufe einen Kontakt ueber Telnyx an");
  pruefe("Telephone module selected", telefon.module.includes("telefon"));
  pruefe("Get Call and Recording Rules", telefon.dynamisch.includes("Aufnahmezustimmung"));
  pruefe("No Github code in telephone tasks", !telefon.dynamisch.includes("- github_read_path:"));

  const email = waehleLukasPrompt("Schreibe eine E-Mail an einen Kunden");
  pruefe("Email only for mail tasks", email.module.includes("email") && email.dynamisch.includes("email_send"));
  const video = waehleLukasPrompt("Erstelle zwei Higgsfield Clips");
  pruefe("Video workflow only for video theme", video.module.includes("video") && video.dynamisch.includes("get_workflow_instructions"));
  const kombinierte = waehleLukasPrompt("Rufe jemanden an und pruefe danach das Repository");
  pruefe("Multiple order loads both modules", kombinierte.module.includes("telefon") && kombinierte.module.includes("code"));
  const fortsetzung = waehleLukasPrompt("Ja, mach weiter " + "Implementiere den Codefix in TypeScript");
  pruefe("Follow-up response retains previous technical order", fortsetzung.module.includes("code"));
  pruefe("Cachepraefix remains identical across different tasks", normal.stabil === code.stabil && code.stabil === telefon.stabil);

  const promptQuelle = readFileSync("src/lib/system-prompt.ts", "utf8");
  const rueckgabe = promptQuelle.slice(promptQuelle.indexOf("`${prompt.stabil}"));
  pruefe("Stable soul BEFORE cache brand", rueckgabe.indexOf("${prompt.stabil}") < rueckgabe.indexOf("${CACHE_TRENNER}"));
  pruefe("Special rules by cache mark", rueckgabe.indexOf("${CACHE_TRENNER}") < rueckgabe.indexOf("${prompt.dynamisch"));

  const original = [
    { role: "system", content: "S".repeat(1300) },
    ...Array.from({ length: 28 }, (_, i) => [
      { role: "user", content: ("Alte Nachricht " + i).padEnd(1800, "A") },
      { role: "assistant", content: ("Alte Antwort " + i).padEnd(1600, "B") },
    ]).flat(),
  ];
  delete process.env.LUKAS_CONTEXT_MAX_CHARS;
  delete process.env.LUKAS_CONTEXT_COMPLEX_MAX_CHARS;
  const simpel = fitLukasContext([...original, { role: "user", content: "Hallo" }]);
  const komplex = fitLukasContext([...original, { role: "user", content: "Analysiere TypeScript Code und Repo" }]);
  pruefe("Simple dialogue requires less progress", simpel.length < komplex.length);
  pruefe("Current message remains", simpel.at(-1)?.content === "Hallo");
  pruefe("System message remains", simpel[0]?.role === "system");
  pruefe("Original Archive Not Changed", original.length === 57);
  const codeHistory = [...original, { role: "user", content: "Analysiere TypeScript Code und Repo" }, { role: "assistant", content: "Code analysiert." }];
  const newTopic = fitLukasContext([...codeHistory, { role: "user", content: "Hallo" }]);
  const continuing = fitLukasContext([...codeHistory, { role: "user", content: "weiter" }]);
  pruefe("new topic does not inherit the large code context goal", newTopic.length < continuing.length);
  process.env.LUKAS_CONTEXT_MAX_CHARS = "150000";
  pruefe("Explicit long limit remains possible", fitLukasContext([...original, { role: "user", content: "Hallo" }]).length === 58);
  delete process.env.LUKAS_CONTEXT_MAX_CHARS;

  console.log("OK: " + checks + " Prompt- und Kontextregressionen. Fester Prompt " +
    normal.stabil.length + " statt " + LUKAS_SOUL.length + " Zeichen, spart " +
    Math.round(100 * (1 - normal.stabil.length / LUKAS_SOUL.length)) + " % am Seelenanteil.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
