/*
 * Gemeinsamer L.U.K.A.S.-Kern (lib/lukas-core): Grenzen und Enterprise-Pfade.
 *
 * 1. Der Kern kennt kein Produkt: kein Import aus artifacts/ oder services/,
 *    keine Produktmodule ueber relative Pfade nach draussen.
 * 2. Eigener Kundenschluessel (providerKey): genau dieser Anbieter, kein
 *    Ausweichen auf einen anderen, keine Weiterleitungen, der Schluessel
 *    landet nicht in der Messung.
 * 3. Verbrauch pro Aufruf ist als gemessen markiert, ein fehlender Beleg
 *    als nicht gemessen (nie eine gemessene Null).
 * 4. Das Tagesbudget haengt am Haken des Produkts, nicht im Kern.
 */
import { build } from "esbuild";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, dirname } from "node:path";
import assert from "node:assert/strict";

const kern = resolve("../../lib/lukas-core/src");
let pruefungen = 0;
const ok = (was, bedingung) => { assert.ok(bedingung, was); pruefungen++; };

// ── 1. Grenzen ────────────────────────────────────────────────────────────
const dateien = [];
const sammle = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? sammle(p) : /\.ts$/.test(n) && dateien.push(p); } };
sammle(kern);
for (const datei of dateien) {
  const text = readFileSync(datei, "utf8");
  for (const [, ziel] of text.matchAll(/(?:from\s+|import\()\s*["']([^"']+)["']/g)) {
    const name = relative(kern, datei);
    ok(`${name}: kein Produktimport (${ziel})`, !/artifacts\/|services\/|@workspace\/(api-server|lukas-ui|enterprise)/.test(ziel));
    if (ziel.startsWith(".")) ok(`${name}: relativer Import bleibt im Kern (${ziel})`, resolve(dirname(datei), ziel).startsWith(kern + "/"));
  }
}

// ── 2.–4. Modellclient mit Kundenschluessel ───────────────────────────────
const dir = mkdtempSync(join(tmpdir(), "kern-check-"));
const out = join(dir, "kern.mjs");
try {
  await build({
    stdin: { contents: `export * from "${kern}/modell/model-client.ts"; export * from "${kern}/haken.ts";`, resolveDir: process.cwd(), loader: "ts" },
    bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "silent", packages: "external",
    plugins: [{ name: "attrappen", setup(b) {
      b.onResolve({ filter: /^@workspace\/(db|integrations-openai-ai)$|(^|\/)logger$/ }, (a) => ({ path: a.path, namespace: "attrappe" }));
      b.onLoad({ filter: /.*/, namespace: "attrappe" }, (a) => ({ loader: "js", contents: a.path.endsWith("logger")
        ? "export const logger = { info(){}, warn(){}, error(){}, debug(){}, child(){ return this; } };"
        : a.path.endsWith("db") ? "export const db = {}; export const verbrauchAuftraege = {}; export const verbrauchAufrufe = {};"
        : "export const openai = { responses: { create: async () => { throw new Error('Plattformschluessel benutzt'); } } };" }));
    } }],
  });
  const m = await import(`file://${out}`);

  const anfragen = [];
  let antwort = () => new Response(JSON.stringify({ id: "msg_1", model: "claude-x", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: { input_tokens: 12, output_tokens: 3 } }), { status: 200 });
  globalThis.fetch = async (url, init) => { anfragen.push({ url: String(url), init }); return antwort(); };
  process.env.ANTHROPIC_API_KEY = "plattform-schluessel";
  process.env.LUKAS_MODEL_FALLBACK_GENERAL = "openai:gpt-x";
  const gebucht = [];
  m.setzeTagesbudgetHaken(async (b) => { gebucht.push(b); });

  const route = { provider: "anthropic", model: "claude-x", profile: "general", reason: "test" };
  const r = await m.callLukasModel({ route, messages: [{ role: "user", content: "Hallo" }], providerKey: "kunden-schluessel" });
  ok("Kundenschluessel geht an den Anbieter", anfragen[0].init.headers["x-api-key"] === "kunden-schluessel");
  ok("keine Weiterleitungen (redirect: error)", anfragen[0].init.redirect === "error");
  ok("Verbrauch pro Aufruf gemessen", r.usage?.measured === true && r.usage.rein === 12 && r.usage.raus === 3);
  await new Promise((s) => setTimeout(s, 0));
  ok("Tagesbudget ueber den Haken des Produkts gebucht", gebucht.length === 1 && gebucht[0].rein === 12);

  anfragen.length = 0;
  antwort = () => new Response("overloaded", { status: 529 });
  await assert.rejects(m.callLukasModel({ route, messages: [{ role: "user", content: "Hallo" }], providerKey: "kunden-schluessel" }));
  ok("mit Kundenschluessel kein Ausweichen auf einen anderen Anbieter", anfragen.length === 1);

  anfragen.length = 0;
  antwort = () => new Response(JSON.stringify({ id: "msg_2", model: "claude-x", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn" }), { status: 200 });
  const ohne = await m.callLukasModel({ route, messages: [{ role: "user", content: "Hallo" }], providerKey: "kunden-schluessel" });
  ok("fehlender Beleg ist nicht gemessen (keine gemessene Null)", ohne.usage?.measured === false);

  m.setzeTagesbudgetHaken(undefined);
  gebucht.length = 0;
  antwort = () => new Response(JSON.stringify({ id: "msg_3", model: "claude-x", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: { input_tokens: 5, output_tokens: 1 } }), { status: 200 });
  await m.callLukasModel({ route, messages: [{ role: "user", content: "Hallo" }] });
  ok("ohne Haken bucht der Kern kein Tagesbudget", gebucht.length === 0);
  ok("ohne Kundenschluessel der Plattformschluessel", anfragen.at(-1).init.headers["x-api-key"] === "plattform-schluessel");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`OK — Kern: ${dateien.length} Dateien ohne Produktimport, Kundenschlüssel strikt (kein Ausweichen, keine Weiterleitung), Verbrauch gemessen/ungemessen, Tagesbudget über Haken (${pruefungen} Prüfungen).`);
