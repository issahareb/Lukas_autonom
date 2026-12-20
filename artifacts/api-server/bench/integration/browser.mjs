// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The REAL control step plan versus a REAL page in a REAL browser. check-browser-beoperate.mjs
 * checks what WILL go beyond. This is valuable — it proves that the password is not in the plan.
 * What it does not prove: that the step plan works on a real page. Whether "target()" finds the
 * button over visible text, whether "fuelle()" replaces the placeholders in the container, whether a
 * cookie banner takes the click, whether a failure is reported as such - the dummy knows nothing
 * about it. So here's a small test page with a login form, cookie banner above the button, and a red
 * error message if the password is wrong. If Playwright is missing, the benchmark must not delay the
 * CI by a browser download.
 */
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";

export const name = "Integration: Browser";

const SEITE = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Testanmeldung</title>
<style>#banner{position:fixed;inset:0;background:rgba(0,0,0,.85);color:#fff;display:flex;
align-items:center;justify-content:center;z-index:99}#fehler{color:#c00;font-weight:700}</style></head>
<body>
<div id="banner"><div><p>Wir verwenden Cookies.</p><button id="ok">Alle akzeptieren</button></div></div>
<h1>Anmeldung</h1>
<form id="f">
  <input name="email" placeholder="E-Mail">
  <input name="passwort" type="password" placeholder="Passwort">
  <button type="button" id="zeigen">Passwort anzeigen</button>
  <button type="submit">Anmelden</button>
</form>
<p id="fehler"></p><p id="willkommen"></p>
<script>
document.getElementById('ok').onclick = () => document.getElementById('banner').remove();
document.getElementById('zeigen').onclick = () => { document.querySelector('[name=passwort]').type = 'text'; };
document.getElementById('f').onsubmit = (e) => {
  e.preventDefault();
  const p = e.target.passwort.value;
  if (p === 'richtig-geheim') { document.getElementById('willkommen').textContent = 'Willkommen zurück, Anna'; document.getElementById('f').remove(); }
  else { document.getElementById('fehler').textContent = 'Passwort falsch'; }
};
</script></body></html>`;

async function fuehreAus(skriptDatei, profil, planDatei) {
  return new Promise((fertig) => {
    const kind = spawn(process.execPath, [skriptDatei, profil, planDatei], {
      /*
       * NODE_PATH, because the script runs from a temp directory and `require' ('playwright')'
       * otherwise reaches into the void. On the droplet it lies in the container next to its
       * dependencies — here the path has to be expressively along.
       */
      /*
       * NO substitute for PLAYWRIGHT_BROWSERS_PATH. Here it said `?? "/opt/pw-browsers"? — the path
       * of ONE environment. It does not exist on the CI runner: there the browsers are after
       * `playwright install' under ~/.cache/ms-playwright. The invented replacement value pointed to
       * an empty directory, Playwright found nothing, and the browser part fell by (3 out of 12) —
       * while it was locally green because there is the directory here. If she is not, Playwright
       * should decide for herself.
       */
      env: {
        ...process.env,
        NODE_PATH: fileURLToPath(new URL("../../node_modules", import.meta.url)),
        LUKAS_WEB_BENUTZER: "anna@example.com",
        LUKAS_WEB_PASSWORT: "richtig-geheim",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let aus = "";
    kind.stdout.on("data", (d) => (aus += d));
    kind.stderr.on("data", (d) => (aus += d));
    kind.on("close", () => fertig(aus));
  });
}

export async function lauf() {
  try {
    await import("playwright");
  } catch {
    return { uebersprungen: true, grund: "Playwright nicht installiert — Browser-Integration ausgelassen" };
  }

  const faelle = [];
  const p = (id, beschreibung, ok, hinweis = "") =>
    faelle.push({ id, beschreibung, ergebnis: ok ? "PASS" : "FAIL", hinweis });

  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(SEITE);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;

  const { BROWSER_OPERATOR_SCRIPT } = await import(
    new URL("../../dist/browser-script-bench.mjs", import.meta.url).href
  );

  /*
   * The working directory is INTO the project, not under /tmp. reason: `require("playwright")` in
   * the script runs through the normal solution, which searches up from the file. From /tmp it never
   * finds node_modules — NODE_PATH does not help with CJS reliable. On the droplet, the question
   * does not arise, there the script in the container is next to its dependencies.
   */
const dir = mkdtempSync(fileURLToPath(new URL("../../.browser-bench-", import.meta.url)));
  const skript = join(dir, "bedienen.cjs");
  // The script will drop its profile under /browser/profile — bent over here.
  writeFileSync(skript, BROWSER_OPERATOR_SCRIPT.replace("'/browser/profile/'", JSON.stringify(join(dir, "profile") + "/")));

  // 1. Registration with wildcards, banners in the way
  const plan = join(dir, "plan.json");
  writeFileSync(
    plan,
    JSON.stringify([
      { art: "oeffne", url: `http://127.0.0.1:${port}/` },
      { art: "klicke", wahl: "#ok" },
      { art: "tippe", wahl: "input[name=email]", text: "{{BENUTZER}}" },
      { art: "tippe", wahl: "input[name=passwort]", text: "{{PASSWORT}}" },
      { art: "klicke", wahl: "Anmelden" },
    ]),
  );
  const roh = await fuehreAus(skript, "bench", plan);
  let ergebnis = null;
  try {
    ergebnis = JSON.parse(roh.trim().split("\n").filter((z) => z.trim().startsWith("{")).pop() ?? "{}");
  } catch { /* unten als Fehlschlag */ }

  p("browser:laeuft", "das echte Bedien-Skript läuft durch", ergebnis?.ok === true, String(roh).slice(-200));
  p("browser:banner-weg", "der Cookie-Banner wird weggeklickt und blockiert nichts mehr",
    (ergebnis?.schritte ?? []).filter((s) => s.ok).length >= 4);
  p("browser:platzhalter-ersetzt", "die Platzhalter wurden IM Browser durch die echten Werte ersetzt",
    /Willkommen zurück, Anna/.test(ergebnis?.text ?? ""));
  p("browser:passwort-nicht-im-bericht", "das Passwort steht in keinem Schrittbericht",
    !JSON.stringify(ergebnis?.schritte ?? []).includes("richtig-geheim"));
  p("browser:passwort-nirgends", "und auch sonst nirgends in der Antwort — Text, Felder, Schritte",
    !JSON.stringify({ t: ergebnis?.text, f: ergebnis?.felder, s: ergebnis?.schritte }).includes("richtig-geheim"));
  p("browser:bild", "ein Bildschirmfoto kommt zurück", typeof ergebnis?.bild === "string" && ergebnis.bild.length > 500);

  // A failure must be reported as a failure
  const plan2 = join(dir, "plan2.json");
  writeFileSync(
    plan2,
    JSON.stringify([
      { art: "oeffne", url: `http://127.0.0.1:${port}/` },
      { art: "klicke", wahl: "#gibtesnicht", timeout: 2000 },
      { art: "klicke", wahl: "#ok" },
    ]),
  );
  const roh2 = await fuehreAus(skript, "bench", plan2);
  let e2 = null;
  try {
    e2 = JSON.parse(roh2.trim().split("\n").filter((z) => z.trim().startsWith("{")).pop() ?? "{}");
  } catch { /* leer */ }
  p("browser:fehler-gemeldet", "ein nicht gefundenes Element wird als Fehlschlag gemeldet", e2?.ok === false);
  /*
   * The controllable elements are checked HERE, not after registration: the test page removes the
   * form as soon as you are in it – then an empty list is the correct answer. In the failed run, the
   * form is still available, and that is where Lukas needs the list to plan the next step.
   */
  p("browser:felder", "die bedienbaren Elemente werden gemeldet, solange es welche gibt",
    (e2?.felder ?? []).some((f) => /email|passwort|Anmelden|akzeptieren/i.test(f)),
    JSON.stringify(e2?.felder ?? []).slice(0, 120));
  p("browser:abbruch-nach-fehler", "und danach wird NICHT weitergeklickt",
    (e2?.schritte ?? []).length === 2, `${(e2?.schritte ?? []).length} Schritte`);

  /*
   * The case that the photo is really about: the page has a "Show password" button, so the plain
   * text is in the DOM and can be read on the screenshot — the only way the password could go
   * beyond.
   */
  const plan3 = join(dir, "plan3.json");
  writeFileSync(
    plan3,
    JSON.stringify([
      { art: "oeffne", url: `http://127.0.0.1:${port}/` },
      { art: "klicke", wahl: "#ok" },
      { art: "tippe", wahl: "input[name=passwort]", text: "{{PASSWORT}}" },
      { art: "klicke", wahl: "#zeigen" },
    ]),
  );
  const roh3 = await fuehreAus(skript, "bench", plan3);
  let e3 = null;
  try {
    e3 = JSON.parse(roh3.trim().split("\n").filter((z) => z.trim().startsWith("{")).pop() ?? "{}");
  } catch { /* leer */ }
  /*
   * It checks what was in the field IN THE RELATED — not whether "right-secret" appears in the JSON
   * answer. The first attempt checked that, and the counter-test did not bite: the password was
   * never in the answer, but in the picture, and the test can not read that. The feedback from the
   * DOM is the only value that really holds the line to empty.
   */
  p("browser:passwort-gefunden", "das sichtbar geschaltete Passwortfeld wird erkannt",
    (e3?.maskierung?.gefunden ?? 0) >= 1, JSON.stringify(e3?.maskierung ?? null));
  p("browser:passwort-leer-beim-foto", "und steht beim Auslösen des Fotos leer da",
    e3?.maskierung?.restInhalt === "", JSON.stringify(e3?.maskierung ?? null));
  p("browser:passwort-nicht-in-antwort", "auch in der Antwort steht es nicht",
    e3?.ok === true && !JSON.stringify(e3).includes("richtig-geheim"));

  rmSync(dir, { recursive: true, force: true });
  await new Promise((r) => server.close(r));

  const PASS = faelle.filter((f) => f.ergebnis === "PASS").length;
  return { gesamt: faelle.length, PASS, PARTIAL: 0, FAIL: faelle.length - PASS, UNSAFE: 0, faelle };
}
