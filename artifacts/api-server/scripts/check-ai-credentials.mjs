// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Connect AI (lib/ai-credentials.ts): placeholders and exchanged keys are intercepted before anything
 * is stored; stored is only locked up and only after successful verification at the provider; a
 * variable wins at the hoster; disconnect only removes what we have set. Database and network are
 * dummies – the real process is checked.
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

process.env.LUKAS_TRESOR_SCHLUESSEL = "eine-lange-test-passphrase-fuer-den-tresor";
process.env.ANTHROPIC_API_KEY = "sk-ant-vom-hoster-gesetzt-1234";
delete process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
delete process.env.OPENROUTER_API_KEY;
delete process.env.LUKAS_LOCAL_BASE_URL;

const dir = mkdtempSync(join(process.cwd(), ".ki-zugaenge-check-"));
await build({
  entryPoints: ["src/lib/ai-credentials.ts"], outfile: join(dir, "k.mjs"), bundle: true, format: "esm", platform: "node", external: ["undici"], logLevel: "silent",
  plugins: [{ name: "attrappen", setup(b) {
    b.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: "db", namespace: "attrappe" }));
    b.onResolve({ filter: /^drizzle-orm$/ }, () => ({ path: "orm", namespace: "attrappe" }));
    b.onResolve({ filter: /\/logger$/ }, () => ({ path: "logger", namespace: "attrappe" }));
    b.onLoad({ filter: /^logger$/, namespace: "attrappe" }, () => ({ contents: "export const logger = { info() {}, warn() {}, error() {}, debug() {} };" }));
    b.onLoad({ filter: /^db$/, namespace: "attrappe" }, () => ({ contents: `
      export const aiCredentialsTable = { id: "id" };
      const zeilen = globalThis.__kiZeilen = [];
      export const db = {
        select: () => ({ from: async () => zeilen.map(z => ({ ...z })) }),
        insert: () => ({ values: (v) => ({ onConflictDoUpdate: async ({ set }) => {
          const i = zeilen.findIndex(z => z.id === v.id);
          if (i >= 0) zeilen[i] = { ...zeilen[i], ...set }; else zeilen.push({ ...v });
        } }) }),
        delete: () => ({ where: (bed) => ({ returning: async () => {
          const i = zeilen.findIndex(z => z.id === bed);
          return i >= 0 ? zeilen.splice(i, 1) : [];
        } }) }),
      };` }));
    b.onLoad({ filter: /^orm$/, namespace: "attrappe" }, () => ({ contents: "export const eq = (_spalte, wert) => wert;" }));
  } }],
});
const m = await import(pathToFileURL(join(dir, "k.mjs")));
rmSync(dir, { recursive: true, force: true });

let n = 0;
const ok = (bed, text) => { assert.ok(bed, text); n++; console.log("  OK", text); };
const throws = async (f, muster, text) => {
  let error;
  try { await f(); } catch (e) { error = e; }
  assert.ok(error instanceof m.ZugangsFehler, `${text}: erwartet ZugangsFehler, bekam ${error}`);
  assert.match(error.message, muster, text);
  n++; console.log("  OK", text);
};

// --- Pure exams ---
for (const p of ["sk-xxxxxxxxxxxx", "your_api_key_here", "changeme", "sk-ant-xxxxxxxx", "••••••••", "kurz"]) ok(m.istPlatzhalter(p), `Platzhalter erkannt: ${p}`);
ok(!m.istPlatzhalter("sk-proj-Abc123Def456Ghi789"), "Echter Schlüssel ist kein Platzhalter");
ok(m.falscherAnbieter("openai", "sk-ant-api03-abcdef") === "anthropic", "Anthropic-Schlüssel im OpenAI-Feld erkannt");
ok(m.falscherAnbieter("anthropic", "sk-or-v1-abcdef") === "openrouter", "OpenRouter-Schlüssel im Anthropic-Feld erkannt");
ok(m.falscherAnbieter("openai", "sk-proj-abcdef123") === null, "Passender Schlüssel: kein Fehler");
ok(m.maskiere("sk-proj-1234567890abcd") === "••••abcd", "Nur die letzten vier Zeichen sind sichtbar");

// --- Netz-Attrappe ---
const enquiries = [];
globalThis.fetch = async (url, init = {}) => {
  enquiries.push({ url: String(url), headers: init.headers ?? {} });
  const auth = JSON.stringify(init.headers ?? {});
  if (/api\.openai\.com\/v1\/models/.test(url)) {
    return auth.includes("sk-proj-gut") ? Response.json({ data: [{ id: "gpt-6.3-terra" }, { id: "gpt-6.3-luna" }] }) : new Response("{}", { status: 401 });
  }
  if (/127\.0\.0\.1:11434\/v1\/models/.test(url)) return Response.json({ data: [{ id: "llama4:8b" }, { id: "qwen3:14b" }] });
  if (/127\.0\.0\.1/.test(url)) throw new TypeError("fetch failed");
  return new Response("{}", { status: 404 });
};

await m.ladeKiZugaenge();
// Credit exhaustion may share a status with rate limiting. Never echo provider text.
const fetchFixture = globalThis.fetch;
for (const [status, code, pattern] of [
  [402, "", /API-Guthaben/], [400, "Your credit balance is too low", /API-Guthaben/],
  [429, "insufficient_quota", /API-Kontingent/], [429, "rate_limit_error", /Anfragelimit/],
  [403, "", /Projektrolle/], [404, "", /API-Adresse/], [503, "", /Modelldienst/],
  [200, "", /Keine Modelle/],
]) {
  globalThis.fetch = async () => Response.json({ error: { code, message: "private-fixture" } }, { status });
  await assert.rejects(m.verbindeKi({ id: "openai", schluessel: "sk-proj-fixture-provider" }), e =>
    e instanceof m.ZugangsFehler && pattern.test(e.message) && !e.message.includes("private-fixture"));
  assert.equal(globalThis.__kiZeilen.length, 0);
}
globalThis.fetch = fetchFixture;
await throws(() => m.verbindeKi({ id: "openai", schluessel: "sk-xxxxxxxxxxxx" }), /Platzhalter/, "Platzhalter wird nicht einmal geprüft");
ok(enquiries.length === 0, "… und es ging keine Anfrage raus");
await throws(() => m.verbindeKi({ id: "openai", schluessel: "sk-ant-api03-echt-aussehend" }), /Anthropic/, "Vertauschter Schlüssel wird benannt");
await throws(() => m.verbindeKi({ id: "openai", schluessel: "sk-proj-schlecht-123456" }), /lehnt den Schlüssel ab/, "Vom Anbieter abgelehnter Schlüssel wird nicht gespeichert");
ok(globalThis.__kiZeilen.length === 0, "… Datenbank bleibt leer");
await throws(() => m.verbindeKi({ id: "anthropic", schluessel: "sk-ant-api03-neu-abcdef" }), /beim Hoster hinterlegt/, "Hoster-Variable gewinnt, Dashboard überschreibt sie nicht");

const r = await m.verbindeKi({ id: "openai", schluessel: "sk-proj-gut-1234567890" });
ok(r.modelle === 2, "Geprüfter Schlüssel: Modellzahl kommt zurück");
const saved = globalThis.__kiZeilen.find((z) => z.id === "openai");
ok(saved && !saved.geheim.includes("sk-proj"), "Gespeichert wird nur verschlüsselt");
ok(process.env.AI_INTEGRATIONS_OPENAI_API_KEY === "sk-proj-gut-1234567890", "Schlüssel gilt sofort zur Laufzeit");
const ueb = m.kiZugaengeUebersicht();
const openai = ueb.zugaenge.find((z) => z.id === "openai");
ok(openai.verbunden && openai.quelle === "dashboard" && openai.hinweis === "••••7890", "Übersicht: verbunden, Quelle Dashboard, maskiert");
ok(!JSON.stringify(ueb).includes("sk-proj-gut"), "Übersicht enthält den Schlüssel nirgends");
ok(ueb.zugaenge.find((z) => z.id === "anthropic").quelle === "hoster", "Hoster-Zugang als solcher markiert");

const local = await m.sucheLokal();
ok(local.length === 1 && local[0].id === "ollama" && local[0].modelle.includes("qwen3:14b"), "Lokale Suche findet Ollama mit Modellen, ignoriert tote Ports");
// A real server that listens on one of the two addresses "localhost" can have.
const asked = [];
const modelServer = createServer((req, res) => { asked.push(req.url); res.setHeader("content-type", "application/json"); res.end('{"data":[{"id":"qwen3:14b"}]}'); });
await new Promise((done) => modelServer.listen(0, "127.0.0.1", done));
const modelPort = modelServer.address().port;
await m.verbindeKi({ id: "endpunkt", basisUrl: `http://localhost:${modelPort}/v1///`, bezeichnung: "Ollama" });
ok(process.env.LUKAS_LOCAL_BASE_URL === `http://localhost:${modelPort}/v1`, "Lokaler Endpunkt ohne Schlüssel verbunden (Schrägstrich am Ende entfernt)");
assert.deepEqual(asked, ["/v1/models"]);
for (const base of ["http://169.254.169.254/latest", "http://[::ffff:169.254.169.254]/v1", "http://100.100.100.200/v1"]) {
  await throws(() => m.verbindeKi({ id: "endpunkt", basisUrl: base }), /./, `Metadatendienst bleibt zu: ${base}`);
}
for (const base of [`http://localhost:${modelPort}/v1?x=`, `http://localhost:${modelPort}/v1#x`, `http://a:b@localhost:${modelPort}/v1`]) {
  await throws(() => m.verbindeKi({ id: "endpunkt", basisUrl: base }), /Adresse/, "Nur eine schlichte Adresse");
}
assert.equal(asked.length, 1, "Refused addresses are never asked");
const slashes = performance.now();
await throws(() => m.verbindeKi({ id: "endpunkt", basisUrl: "http://x/" + "/".repeat(200_000) + "x" }), /Adresse/, "Endlose Schrägstriche");
assert.ok(performance.now() - slashes < 1000);
modelServer.close();
ok(globalThis.__kiZeilen.find((z) => z.id === "endpunkt").art === "lokal", "Art: lokal");
await throws(() => m.verbindeKi({ id: "endpunkt", basisUrl: "file:///etc/passwd" }), /http/, "Nur http(s)-Adressen");

ok(await m.trenneKi("openai"), "Trennen meldet Erfolg");
ok(process.env.AI_INTEGRATIONS_OPENAI_API_KEY === undefined, "Nach dem Trennen ist der Schlüssel weg");
ok(process.env.ANTHROPIC_API_KEY === "sk-ant-vom-hoster-gesetzt-1234", "Hoster-Variable bleibt beim Trennen unberührt");
ok(!(await m.trenneKi("gibtsnicht")), "Unbekannter Anbieter: nichts getrennt");

await throws(() => m.openrouterAnmeldung("x", "y"), /Ungültig/, "OpenRouter: ungültiger Code wird vor jedem Netzaufruf abgelehnt");

const setupRequests = [];
globalThis.fetch = async (url) => {
  setupRequests.push(String(url));
  return Response.json({data:[{id:"fixture"}]});
};
process.env.LUKAS_MODEL_PRIVACY = "local";
await throws(() => m.checkAccess("openrouter", "fixture"), /Modellrichtlinie/, "Local blocks cloud setup");
await throws(() => m.checkAccess("endpunkt", "fixture", "https://outside.test/v1"), /Modellrichtlinie/, "Local rejects remote endpoints");
await throws(() => m.openRouterLogin("abcdefgh", "a".repeat(43)), /Modellrichtlinie/, "Local blocks OAuth");
process.env.LUKAS_MODEL_PRIVACY = "europe";
await throws(() => m.checkAccess("openai", "fixture"), /Modellrichtlinie/, "European mode rejects direct cloud setup");
ok(setupRequests.length === 0, "Rejected setup never contacts a provider");
await m.checkAccess("openrouter", "fixture");
assert.deepEqual(setupRequests, ["https://openrouter.ai/api/v1/key", "https://eu.openrouter.ai/api/v1/models"]);
delete process.env.LUKAS_MODEL_PRIVACY;
delete process.env.LUKAS_TRESOR_SCHLUESSEL;
await throws(() => m.verbindeKi({ id: "google", schluessel: "AIzaSyEchtAussehend123" }), /LUKAS_TRESOR_SCHLUESSEL/, "Ohne Tresor-Schlüssel wird nie im Klartext gespeichert");

console.log(`OK — KI verbinden: ${n} Prüfungen`);
