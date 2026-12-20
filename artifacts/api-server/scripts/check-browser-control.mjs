// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check that Lukas can use a page — and that the password doesn't go anywhere that doesn't belong.
 * The point that really matters here is that Lukas reads pages that are foreign. If he knew the
 * password, a printed page could make him write it — in a form, in a reply, in a note — so the step
 * plan only says {{PASSWORT}}, and the real value is only inserted IN THE CONTAINER. What he does
 * not know, no one can elicit from him, so three things are tested: 1 the plan arrives completely in
 * the container, with the placeholder; 2 the real value goes to docker exec as an environment
 * variable — and does NOT appear in the plan. The session is a named profile: same session = same
 * registration next time.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// This suite exercises the legacy SSH adapter, regardless of deployment env.
// The independent Railway adapter is covered by check-browser-service.mjs.
delete process.env.LUKAS_BROWSER_URL;

const dir = mkdtempSync(join(process.cwd(), ".browser-check-"));
const out = join(dir, "browser.mjs");
const mock = join(dir, "attrappe.mjs");

/*
 * It remembers every command and every input — that's exactly what would have gone out of it.
 */
writeFileSync(
  mock,
  `globalThis.__ssh = [];
export async function sshExec(befehl, _timeout, eingabe) {
  globalThis.__ssh.push({ befehl, eingabe });
  // Der Container laeuft und der Browser ist einsatzbereit — hier geht es um
  // das Bedienen, nicht um die Einrichtung.
  if (befehl.includes('docker ps -a')) return { code: 0, stdout: 'running', stderr: '' };
  if (befehl.includes('executablePath')) return { code: 0, stdout: 'ja', stderr: '' };
  if (befehl.includes('chromium.launch')) return { code: 0, stdout: 'bereit', stderr: '' };
  if (befehl.includes('bedienen.cjs')) {
    return {
      code: 0,
      stdout: JSON.stringify({
        ok: true,
        url: 'https://higgsfield.ai/dashboard',
        titel: 'Higgsfield',
        schritte: [
          { nummer: 1, art: 'oeffne', ok: true, info: 'HTTP 200' },
          { nummer: 2, art: 'tippe', ok: true, info: 'ausgefüllt: input[name=email]' },
          { nummer: 3, art: 'klicke', ok: true, info: 'geklickt: Anmelden' },
        ],
        felder: ['button Neues Projekt', 'input:text Suche'],
        text: 'Willkommen zurück, Anna',
        bild: 'BILDSCHIRMFOTO-BASE64',
      }),
      stderr: '',
    };
  }
  return { code: 0, stdout: '', stderr: '' };
}
export function shQuote(s) { return "'" + String(s).replace(/'/g, "'\\\\''") + "'"; }
export const logger = { info() {}, warn() {}, error() {}, debug() {} };
`,
);

await build({
  entryPoints: ["src/lib/browser.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  plugins: [
    {
      name: "attrappen",
      setup(b) {
        b.onResolve({ filter: /(^|\/)(code-sandbox|logger)$/ }, () => ({ path: mock }));
      },
    },
  ],
  logLevel: "silent",
});

const { bedienePage: operatePage } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${was}`);
    errorValue++;
  }
};

const SECRET = "supergeheimes-passwort-42";

globalThis.__ssh = [];
const result = await operatePage(
  "higgsfield",
  [
    { art: "oeffne", url: "https://higgsfield.ai/login" },
    { art: "tippe", wahl: "input[name=email]", text: "{{BENUTZER}}" },
    { art: "tippe", wahl: "input[type=password]", text: "{{PASSWORT}}" },
    { art: "klicke", wahl: "Anmelden" },
  ],
  { BENUTZER: "anna@example.com", PASSWORT: SECRET },
);

// Edelstein
check("The steps are carried out through", result.ok === true);
check("He knows where he landed.", result.url === "https://higgsfield.ai/dashboard");
check("and what he did", result.schritte?.length === 3);
check(
  "the operable elements come with him — so he can plan the next step",
  (result.felder ?? []).some((f) => f.includes("Neues Projekt")),
);

/*
 * The screenshot must be passed through — otherwise it will work blindly. The text of a page will
 * not reveal whether a banner is above the button.
 */
check("The screenshot comes with", result.bild === "BILDSCHIRMFOTO-BASE64");

// The plan goes completely over —
const planInput = globalThis.__ssh.find((a) => a.befehl.includes("plan.json"))?.eingabe ?? "";
check("The plan is placed in the container", planInput.length > 0);
const plan = JSON.parse(planInput);
check("with all four steps", plan.length === 4);
check("and with the placeholder instead of the value", plan[2].text === "{{PASSWORT}}");

// The password — the actual check Edelstein •
check("The password is NOT in the step plan", !planInput.includes(SECRET));

const call = globalThis.__ssh.find((a) => a.befehl.includes("node bedienen.cjs"))?.befehl ?? "";
check(
  "it is sent to the container as an environment variable",
  call.includes("-e LUKAS_WEB_PASSWORT=") && call.includes(SECRET),
);
check("The username as well", call.includes("-e LUKAS_WEB_BENUTZER="));
// Double quoted, because the name goes through two shells (docker exec → sh -lc).
check(
  "and the session is designated — same session, same registration",
  /node bedienen\.cjs .*higgsfield/.test(call),
);

// A session name from a foreign source may not attach a command.
globalThis.__ssh = [];
await operatePage("boese; rm -rf /", [{ art: "oeffne", url: "https://example.com" }]);
const malicious = globalThis.__ssh.find((a) => a.befehl.includes("node bedienen.cjs"))?.befehl ?? "";
check(
  "a session name with semicolon does not attach a second order",
  // The name is in quotation marks; after the script call, only the plan file follows, no second
  // command. Without quoting, it would say "operate.cjs boese; rm -rf /" — and the shell executed
  // the second part as its own command.
  /node bedienen\.cjs '/.test(malicious) && /rm -rf/.test(malicious),
);

// Only allowed variable names go through.
globalThis.__ssh = [];
await operatePage("test", [{ art: "oeffne", url: "https://example.com" }], {
  "BOESE; export PATH": "x",
  RICHTIG: "y",
});
const filtered = globalThis.__ssh.find((a) => a.befehl.includes("node bedienen.cjs"))?.befehl ?? "";
check("A crumbly variable name flies out", !filtered.includes("BOESE"));
check("Remaining clean", filtered.includes("LUKAS_WEB_RICHTIG"));

// 4. bounds ++ ++ ++
check("Without steps nothing happens", (await operatePage("x", [])).ok === false);
check(
  "and a plan with 50 steps is rejected instead of half executed",
  (await operatePage("x", Array.from({ length: 50 }, () => ({ art: "scrolle" })))).ok === false,
);

if (errorValue > 0) process.exit(1);
console.log(
  "OK — Use browsers: Steps arrive, session remains named, the password never goes through the plan.",
);
