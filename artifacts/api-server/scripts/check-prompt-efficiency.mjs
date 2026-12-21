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
  'export const IMAGE_MARKER = "LUKAS_TEST_BILD";',
].join("\n"));

let checks = 0;
function check(name, value) {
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
  const { waehleLukasPrompt: chooseLukasPrompt } = await import(pathToFileURL(join(dir, "lukas-prompt-selection.mjs")));
  const { fitLukasContext } = await import(pathToFileURL(join(dir, "context-window.mjs")));

  const normal = chooseLukasPrompt("Hallo, wie geht es dir?");
  check("short question without expensive special modules", normal.module.length === 0);
  check("Core at least 55 percent kuerzer", normal.stabil.length < LUKAS_SOUL.length * 0.45);
  check("Personality is maintained", normal.stabil.includes("## CHARACTER"));
  check("Autonomy is maintained", normal.stabil.includes("## DU HANDELST"));
  check("Permits remain", normal.stabil.includes("## FREIGABEN"));
  check("Limits on third-party content are maintained", normal.stabil.includes("## POST VON FREMDEN"));
  check("Data protection and access rules are maintained", normal.stabil.includes("## {{BETREIBER_GROSS}}S ZUGÄNGE"));
  check("Thoughts and rules of feeling are preserved", normal.stabil.includes("## EMOTIONALE REALITÄT"));
  check("No unneeded GitHub tool rules", !normal.stabil.includes("- github_read_path:"));
  check("No unneedy telephone rules", !normal.stabil.includes("- telefon_kontakte:"));

  const code = chooseLukasPrompt("Implementiere einen Bugfix in meinem TypeScript Repo");
  check("Code module selected", code.module.includes("code"));
  check("Complete code paths in the module", code.dynamisch.includes("- github_read_path:"));
  check("Sandbox and host instructions in the module", code.dynamisch.includes("execute_command"));
  check("No telephone text in code tasks", !code.dynamisch.includes("- telefon_kontakte:"));

  const phone = chooseLukasPrompt("Rufe einen Kontakt ueber Telnyx an");
  check("Telephone module selected", phone.module.includes("telefon"));
  check("Get Call and Recording Rules", phone.dynamisch.includes("Aufnahmezustimmung"));
  check("No Github code in telephone tasks", !phone.dynamisch.includes("- github_read_path:"));

  const email = chooseLukasPrompt("Schreibe eine E-Mail an einen Kunden");
  check("Email only for mail tasks", email.module.includes("email") && email.dynamisch.includes("email_send"));
  const video = chooseLukasPrompt("Erstelle zwei Higgsfield Clips");
  check("Video workflow only for video theme", video.module.includes("video") && video.dynamisch.includes("get_workflow_instructions"));
  const combined = chooseLukasPrompt("Rufe jemanden an und pruefe danach das Repository");
  check("Multiple order loads both modules", combined.module.includes("telefon") && combined.module.includes("code"));
  const continuation = chooseLukasPrompt("Ja, mach weiter " + "Implementiere den Codefix in TypeScript");
  check("Follow-up response retains previous technical order", continuation.module.includes("code"));
  check("Cachepraefix remains identical across different tasks", normal.stabil === code.stabil && code.stabil === phone.stabil);

  const promptSource = readFileSync("src/lib/system-prompt.ts", "utf8");
  const returned = promptSource.slice(promptSource.indexOf("`${prompt.stabil}"));
  check("Stable soul BEFORE cache brand", returned.indexOf("${prompt.stabil}") < returned.indexOf("${CACHE_SEPARATOR}"));
  check("Special rules by cache mark", returned.indexOf("${CACHE_SEPARATOR}") < returned.indexOf("${prompt.dynamisch"));

  const original = [
    { role: "system", content: "S".repeat(1300) },
    ...Array.from({ length: 28 }, (_, i) => [
      { role: "user", content: ("Alte Nachricht " + i).padEnd(1800, "A") },
      { role: "assistant", content: ("Alte Antwort " + i).padEnd(1600, "B") },
    ]).flat(),
  ];
  delete process.env.LUKAS_CONTEXT_MAX_CHARS;
  delete process.env.LUKAS_CONTEXT_COMPLEX_MAX_CHARS;
  const simple = fitLukasContext([...original, { role: "user", content: "Hallo" }]);
  const complex = fitLukasContext([...original, { role: "user", content: "Analysiere TypeScript Code und Repo" }]);
  check("Simple dialogue requires less progress", simple.length < complex.length);
  check("Current message remains", simple.at(-1)?.content === "Hallo");
  check("System message remains", simple[0]?.role === "system");
  check("Original Archive Not Changed", original.length === 57);
  const codeHistory = [...original, { role: "user", content: "Analysiere TypeScript Code und Repo" }, { role: "assistant", content: "Code analysiert." }];
  const newTopic = fitLukasContext([...codeHistory, { role: "user", content: "Hallo" }]);
  const continuing = fitLukasContext([...codeHistory, { role: "user", content: "weiter" }]);
  check("new topic does not inherit the large code context goal", newTopic.length < continuing.length);
  process.env.LUKAS_CONTEXT_MAX_CHARS = "150000";
  check("Explicit long limit remains possible", fitLukasContext([...original, { role: "user", content: "Hallo" }]).length === 58);
  delete process.env.LUKAS_CONTEXT_MAX_CHARS;

  console.log("OK: " + checks + " Prompt- und Kontextregressionen. Fester Prompt " +
    normal.stabil.length + " statt " + LUKAS_SOUL.length + " Zeichen, spart " +
    Math.round(100 * (1 - normal.stabil.length / LUKAS_SOUL.length)) + " % am Seelenanteil.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
