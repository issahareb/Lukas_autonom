// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check that an SSH error arrives as a diagnosis and not as Raetsel. ANLASS: in the dashboard it
 * said "Error: Timed out while waiting for handshake". She doesn't tell Lukas or Anna what's going
 * on — and most importantly, she doesn't say it had nothing to do with the browser, but rather that
 * the droplet didn't respond. Each cause gets its own sentence. "Server off," "Key doesn't fit" and
 * "Wrong port" lead to three different handles; a common message for all three is no help. Without
 * that, Lukas tries the siblings through and burns three laps at the same cause. 3 It says he can't
 * fix it himself. An agent who thinks another attempt turns on a server that's off tries it up to
 * the lap limit.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Legacy diagnostics first, then verify the independent browser below.
delete process.env.LUKAS_BROWSER_URL;

const dir = mkdtempSync(join(process.cwd(), ".ssh-check-"));
const out = join(dir, "s.mjs");
const mock = join(dir, "a.mjs");

writeFileSync(
  mock,
  `export const db = new Proxy({}, { get: () => () => ({}) });
export default new Proxy({}, { get: () => () => ({}) });
export const logger = { info(){},warn(){},error(){},debug(){} };
export class Client {}
`,
);

await build({
  entryPoints: ["src/lib/code-sandbox.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "@workspace/db": mock, "drizzle-orm": mock, ssh2: mock },
  plugins: [
    { name: "a", setup(b) { b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: mock })); } },
  ],
  logLevel: "silent",
}).catch((e) => {
  console.error("Bundle failed:", String(e.message).slice(0, 400));
  process.exit(1);
});

process.env.VPS_SSH_HOST = "203.0.113.7";
const { sshDiagnose } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) { console.error(`FEHLER: ${was}`); errorValue++; }
};

const withCode = (msg, code) => Object.assign(new Error(msg), { code });

// Each cause gets its own sentence
const cases = [
  ["Timed out while waiting for handshake", undefined, /antwortet nicht auf SSH|Server ist aus/i],
  ["All configured authentication methods failed", undefined, /Schlüssel|VPS_SSH_KEY/i],
  ["connect ECONNREFUSED 203.0.113.7:22", "ECONNREFUSED", /nimmt niemand ab|SSH-Dienst/i],
  ["getaddrinfo ENOTFOUND droplet.example", "ENOTFOUND", /auflösen|Adresse stimmt nicht/i],
  ["connect ETIMEDOUT", "ETIMEDOUT", /über das Netz nicht erreichbar/i],
];

const sentences = new Set();
for (const [msg, code, muster] of cases) {
  const text = sshDiagnose(withCode(msg, code));
  check(`"${msg.slice(0, 34)}…" wird erkannt`, muster.test(text));
  check("... and calls the host", text.includes("203.0.113.7"));
  sentences.add(text.split(" Betroffen")[0]);
}
check(
  "The five causes result in five different diagnoses",
  sentences.size === cases.length,
);

// Edelstein — — – – ++ Edelstein • •
for (const [msg, code] of cases) {
  const text = sshDiagnose(withCode(msg, code));
  check(
    `"${msg.slice(0, 24)}…": es steht dabei, dass alle Droplet-Werkzeuge betroffen sind`,
    /Sandbox, Browser/.test(text),
  );
  check(
    `"${msg.slice(0, 24)}…": und dass er die Geschwister nicht durchprobieren soll`,
    /nicht die anderen Werkzeuge durch/.test(text),
  );
  check(
    `"${msg.slice(0, 24)}…": und dass Anna ran muss`,
    /melde_dich_beim_betreiber/.test(text),
  );
}

// Unknown is classified, not replaced ÷ Edelstein • — Strategie
/*
 * If we do NOT know the cause, the original message must be preserved – otherwise you have a
 * huebsche diagnosis and no trace of the actual error.
 */
{
  const text = sshDiagnose(new Error("Etwas völlig Unerwartetes ist passiert"));
  check("The original message shall be retained", text.includes("Etwas völlig Unerwartetes"));
  check("with prior arrangement", /SSH zum Droplet/.test(text));
  check("and the extent of the", /Sandbox, Browser/.test(text));
}

// The raw library message is never alone ÷ — – - konzept
{
  const text = sshDiagnose(new Error("Timed out while waiting for handshake"));
  check(
    "die nackte ssh2-Meldung wird NICHT einfach durchgereicht",
    text !== "Timed out while waiting for handshake" && text.length > 120,
  );
}

// 5. And it's also really wired ÷
/*
 * The best diagnosis doesn't suck if sshExec continues to pass the raw error, and that can only be
 * checked by the source code — a real SSH connection doesn't have this run, and a dummy of it would
 * test the very wiring that it's about. It says this consciously: without this line, the
 * counter-test "pass through raw error" went through the green.
 */
{
  const source = await import("node:fs").then((fs) =>
    fs.readFileSync("src/lib/code-sandbox.ts", "utf8"),
  );
  /*
   * Checked on the property, not on the wording: the diagnosis is generated and thrown, the raw
   * error is not. The first draft woertlich searched for `reject(new error(sshdiagnosis(err))`—and
   * failed once the line was rebuilt for another reason, although the feature continued to be true.
   * A test that turns red when renamed will teach you to adjust it instead of reading it.
   */
  check(
    "die Diagnose wird im Fehlerpfad erzeugt",
    /sshDiagnose\(err\)/.test(source),
  );
  check(
    "und geworfen wird sie, nicht der rohe Fehler",
    /reject\(new Error\(diagnose\)\)|reject\(new Error\(sshDiagnose\(err\)\)\)/.test(source) &&
      !/finish\(\(\) => reject\(err\)\)/.test(source),
  );
  /*
   * The connection setup has always been given ssh2s default of 20 seconds — even if the caller had
   * 180 — which is exactly why the call failed in the dashboard after 20.0 seconds.
   */
  check(
    "das Zeitlimit des Aufrufers gilt auch für den Verbindungsaufbau",
    /readyTimeout:\s*Math\.min\(Math\.max\(timeoutMs/.test(source),
  );
}

process.env.LUKAS_BROWSER_URL = "http://browser.internal:8080";
const unabhängig = sshDiagnose(new Error("All configured authentication methods failed"));
check("VPS error does not declare the Railway browser to be failed", /bleiben verfügbar/.test(unabhängig) && !/Sandbox, Browser/.test(unabhängig));
delete process.env.LUKAS_BROWSER_URL;

if (errorValue > 0) process.exit(1);
console.log(
  "OK — SSH diagnosis: each cause has its own sentence, with scope and jurisdiction instead of a nude library message.",
);
