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
const attrappe = join(dir, "attrappe.mjs");

/*
 * It remembers every command and every input — that's exactly what would have gone out of it.
 */
writeFileSync(
  attrappe,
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
        b.onResolve({ filter: /(^|\/)(code-sandbox|logger)$/ }, () => ({ path: attrappe }));
      },
    },
  ],
  logLevel: "silent",
});

const { bedienePage } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) {
    console.error(`FEHLER: ${was}`);
    fehler++;
  }
};

const GEHEIM = "supergeheimes-passwort-42";

globalThis.__ssh = [];
const ergebnis = await bedienePage(
  "higgsfield",
  [
    { art: "oeffne", url: "https://higgsfield.ai/login" },
    { art: "tippe", wahl: "input[name=email]", text: "{{BENUTZER}}" },
    { art: "tippe", wahl: "input[type=password]", text: "{{PASSWORT}}" },
    { art: "klicke", wahl: "Anmelden" },
  ],
  { BENUTZER: "anna@example.com", PASSWORT: GEHEIM },
);

// Edelstein
pruefe("The steps are carried out through", ergebnis.ok === true);
pruefe("He knows where he landed.", ergebnis.url === "https://higgsfield.ai/dashboard");
pruefe("and what he did", ergebnis.schritte?.length === 3);
pruefe(
  "the operable elements come with him — so he can plan the next step",
  (ergebnis.felder ?? []).some((f) => f.includes("Neues Projekt")),
);

/*
 * The screenshot must be passed through — otherwise it will work blindly. The text of a page will
 * not reveal whether a banner is above the button.
 */
pruefe("The screenshot comes with", ergebnis.bild === "BILDSCHIRMFOTO-BASE64");

// The plan goes completely over —
const planEingabe = globalThis.__ssh.find((a) => a.befehl.includes("plan.json"))?.eingabe ?? "";
pruefe("The plan is placed in the container", planEingabe.length > 0);
const plan = JSON.parse(planEingabe);
pruefe("with all four steps", plan.length === 4);
pruefe("and with the placeholder instead of the value", plan[2].text === "{{PASSWORT}}");

// The password — the actual check Edelstein •
pruefe("The password is NOT in the step plan", !planEingabe.includes(GEHEIM));

const aufruf = globalThis.__ssh.find((a) => a.befehl.includes("node bedienen.cjs"))?.befehl ?? "";
pruefe(
  "it is sent to the container as an environment variable",
  aufruf.includes("-e LUKAS_WEB_PASSWORT=") && aufruf.includes(GEHEIM),
);
pruefe("The username as well", aufruf.includes("-e LUKAS_WEB_BENUTZER="));
// Double quoted, because the name goes through two shells (docker exec → sh -lc).
pruefe(
  "and the session is designated — same session, same registration",
  /node bedienen\.cjs .*higgsfield/.test(aufruf),
);

// A session name from a foreign source may not attach a command.
globalThis.__ssh = [];
await bedienePage("boese; rm -rf /", [{ art: "oeffne", url: "https://example.com" }]);
const boese = globalThis.__ssh.find((a) => a.befehl.includes("node bedienen.cjs"))?.befehl ?? "";
pruefe(
  "a session name with semicolon does not attach a second order",
  // The name is in quotation marks; after the script call, only the plan file follows, no second
  // command. Without quoting, it would say "operate.cjs boese; rm -rf /" — and the shell executed
  // the second part as its own command.
  /node bedienen\.cjs '/.test(boese) && /rm -rf/.test(boese),
);

// Only allowed variable names go through.
globalThis.__ssh = [];
await bedienePage("test", [{ art: "oeffne", url: "https://example.com" }], {
  "BOESE; export PATH": "x",
  RICHTIG: "y",
});
const gefiltert = globalThis.__ssh.find((a) => a.befehl.includes("node bedienen.cjs"))?.befehl ?? "";
pruefe("A crumbly variable name flies out", !gefiltert.includes("BOESE"));
pruefe("Remaining clean", gefiltert.includes("LUKAS_WEB_RICHTIG"));

// 4. bounds ++ ++ ++
pruefe("Without steps nothing happens", (await bedienePage("x", [])).ok === false);
pruefe(
  "and a plan with 50 steps is rejected instead of half executed",
  (await bedienePage("x", Array.from({ length: 50 }, () => ({ art: "scrolle" })))).ok === false,
);

if (fehler > 0) process.exit(1);
console.log(
  "OK — Use browsers: Steps arrive, session remains named, the password never goes through the plan.",
);
