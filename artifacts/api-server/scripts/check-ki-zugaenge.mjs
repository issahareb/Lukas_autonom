// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * KI verbinden (lib/ki-zugaenge.ts): Platzhalter und vertauschte Schluessel
 * werden abgefangen, bevor irgendetwas gespeichert wird; gespeichert wird nur
 * verschluesselt und nur nach erfolgreicher Pruefung beim Anbieter; eine
 * Variable beim Hoster gewinnt; Trennen entfernt nur, was wir gesetzt haben.
 *
 * Datenbank und Netz sind Attrappen — geprueft wird der echte Ablauf.
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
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
  entryPoints: ["src/lib/ki-zugaenge.ts"], outfile: join(dir, "k.mjs"), bundle: true, format: "esm", platform: "node", logLevel: "silent",
  plugins: [{ name: "attrappen", setup(b) {
    b.onResolve({ filter: /^@workspace\/db$/ }, () => ({ path: "db", namespace: "attrappe" }));
    b.onResolve({ filter: /^drizzle-orm$/ }, () => ({ path: "orm", namespace: "attrappe" }));
    b.onResolve({ filter: /\/logger$/ }, () => ({ path: "logger", namespace: "attrappe" }));
    b.onLoad({ filter: /^logger$/, namespace: "attrappe" }, () => ({ contents: "export const logger = { info() {}, warn() {}, error() {}, debug() {} };" }));
    b.onLoad({ filter: /^db$/, namespace: "attrappe" }, () => ({ contents: `
      export const kiZugaengeTable = { id: "id" };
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
const wirft = async (f, muster, text) => {
  let fehler;
  try { await f(); } catch (e) { fehler = e; }
  assert.ok(fehler instanceof m.ZugangsFehler, `${text}: erwartet ZugangsFehler, bekam ${fehler}`);
  assert.match(fehler.message, muster, text);
  n++; console.log("  OK", text);
};

// --- Reine Pruefungen ---
for (const p of ["sk-xxxxxxxxxxxx", "your_api_key_here", "changeme", "sk-ant-xxxxxxxx", "••••••••", "kurz"]) ok(m.istPlatzhalter(p), `Platzhalter erkannt: ${p}`);
ok(!m.istPlatzhalter("sk-proj-Abc123Def456Ghi789"), "Echter Schlüssel ist kein Platzhalter");
ok(m.falscherAnbieter("openai", "sk-ant-api03-abcdef") === "anthropic", "Anthropic-Schlüssel im OpenAI-Feld erkannt");
ok(m.falscherAnbieter("anthropic", "sk-or-v1-abcdef") === "openrouter", "OpenRouter-Schlüssel im Anthropic-Feld erkannt");
ok(m.falscherAnbieter("openai", "sk-proj-abcdef123") === null, "Passender Schlüssel: kein Fehler");
ok(m.maskiere("sk-proj-1234567890abcd") === "••••abcd", "Nur die letzten vier Zeichen sind sichtbar");

// --- Netz-Attrappe ---
const anfragen = [];
globalThis.fetch = async (url, init = {}) => {
  anfragen.push({ url: String(url), headers: init.headers ?? {} });
  const auth = JSON.stringify(init.headers ?? {});
  if (/api\.openai\.com\/v1\/models/.test(url)) {
    return auth.includes("sk-proj-gut") ? Response.json({ data: [{ id: "gpt-6.3-terra" }, { id: "gpt-6.3-luna" }] }) : new Response("{}", { status: 401 });
  }
  if (/127\.0\.0\.1:11434\/v1\/models/.test(url)) return Response.json({ data: [{ id: "llama4:8b" }, { id: "qwen3:14b" }] });
  if (/127\.0\.0\.1/.test(url)) throw new TypeError("fetch failed");
  return new Response("{}", { status: 404 });
};

await m.ladeKiZugaenge();
await wirft(() => m.verbindeKi({ id: "openai", schluessel: "sk-xxxxxxxxxxxx" }), /Platzhalter/, "Platzhalter wird nicht einmal geprüft");
ok(anfragen.length === 0, "… und es ging keine Anfrage raus");
await wirft(() => m.verbindeKi({ id: "openai", schluessel: "sk-ant-api03-echt-aussehend" }), /Anthropic/, "Vertauschter Schlüssel wird benannt");
await wirft(() => m.verbindeKi({ id: "openai", schluessel: "sk-proj-schlecht-123456" }), /lehnt den Schlüssel ab/, "Vom Anbieter abgelehnter Schlüssel wird nicht gespeichert");
ok(globalThis.__kiZeilen.length === 0, "… Datenbank bleibt leer");
await wirft(() => m.verbindeKi({ id: "anthropic", schluessel: "sk-ant-api03-neu-abcdef" }), /beim Hoster hinterlegt/, "Hoster-Variable gewinnt, Dashboard überschreibt sie nicht");

const r = await m.verbindeKi({ id: "openai", schluessel: "sk-proj-gut-1234567890" });
ok(r.modelle === 2, "Geprüfter Schlüssel: Modellzahl kommt zurück");
const gespeichert = globalThis.__kiZeilen.find((z) => z.id === "openai");
ok(gespeichert && !gespeichert.geheim.includes("sk-proj"), "Gespeichert wird nur verschlüsselt");
ok(process.env.AI_INTEGRATIONS_OPENAI_API_KEY === "sk-proj-gut-1234567890", "Schlüssel gilt sofort zur Laufzeit");
const ueb = m.kiZugaengeUebersicht();
const openai = ueb.zugaenge.find((z) => z.id === "openai");
ok(openai.verbunden && openai.quelle === "dashboard" && openai.hinweis === "••••7890", "Übersicht: verbunden, Quelle Dashboard, maskiert");
ok(!JSON.stringify(ueb).includes("sk-proj-gut"), "Übersicht enthält den Schlüssel nirgends");
ok(ueb.zugaenge.find((z) => z.id === "anthropic").quelle === "hoster", "Hoster-Zugang als solcher markiert");

const lokal = await m.sucheLokal();
ok(lokal.length === 1 && lokal[0].id === "ollama" && lokal[0].modelle.includes("qwen3:14b"), "Lokale Suche findet Ollama mit Modellen, ignoriert tote Ports");
await m.verbindeKi({ id: "endpunkt", basisUrl: "http://127.0.0.1:11434/v1/", bezeichnung: "Ollama" });
ok(process.env.LUKAS_LOCAL_BASE_URL === "http://127.0.0.1:11434/v1", "Lokaler Endpunkt ohne Schlüssel verbunden (Schrägstrich am Ende entfernt)");
ok(globalThis.__kiZeilen.find((z) => z.id === "endpunkt").art === "lokal", "Art: lokal");
await wirft(() => m.verbindeKi({ id: "endpunkt", basisUrl: "file:///etc/passwd" }), /http/, "Nur http(s)-Adressen");

ok(await m.trenneKi("openai"), "Trennen meldet Erfolg");
ok(process.env.AI_INTEGRATIONS_OPENAI_API_KEY === undefined, "Nach dem Trennen ist der Schlüssel weg");
ok(process.env.ANTHROPIC_API_KEY === "sk-ant-vom-hoster-gesetzt-1234", "Hoster-Variable bleibt beim Trennen unberührt");
ok(!(await m.trenneKi("gibtsnicht")), "Unbekannter Anbieter: nichts getrennt");

await wirft(() => m.openrouterAnmeldung("x", "y"), /Ungültig/, "OpenRouter: ungültiger Code wird vor jedem Netzaufruf abgelehnt");

delete process.env.LUKAS_TRESOR_SCHLUESSEL;
await wirft(() => m.verbindeKi({ id: "google", schluessel: "AIzaSyEchtAussehend123" }), /LUKAS_TRESOR_SCHLUESSEL/, "Ohne Tresor-Schlüssel wird nie im Klartext gespeichert");

console.log(`OK — KI verbinden: ${n} Prüfungen`);
