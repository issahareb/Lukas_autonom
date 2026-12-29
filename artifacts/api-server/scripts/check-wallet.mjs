// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// The wallet on a real PostgreSQL: values stay encrypted, reach only the plan that needs them, and open with the code alone.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { createTestDatabase } from "../../../lib/db/disposable.mjs";

const dir = mkdtempSync(join(process.cwd(), ".wallet-check-")), stub = join(dir, "stub.mjs"), out = join(dir, "entry.mjs");
let fixture, m, server;
try {
  fixture = await createTestDatabase();
  process.env.LUKAS_WALLET_TENANT = "personal";
  Object.assign(process.env, { DATABASE_URL: fixture.url, LUKAS_TRESOR_SCHLUESSEL: "a-long-random-passphrase-for-this-test" });
  const deploy = spawnSync("npm", ["run", "db:deploy"], { cwd: join(process.cwd(), "../.."), env: process.env, encoding: "utf8" });
  assert.equal(deploy.status, 0, deploy.stdout + deploy.stderr);
  writeFileSync(stub, "export const lines=[];const keep=(...a)=>{lines.push(JSON.stringify(a))};export const logger={info:keep,warn:keep,error:keep};");
  await build({ stdin: { contents: `export { checkPolicy, markExternalContent } from "./src/lib/policy";
    export { approvedCall } from "./src/lib/approved-call";
    export { default as decisions } from "./src/routes/approvals";
    export { lukasAuth } from "./src/middlewares/auth";
    export * from "./src/lib/wallet"; export { resolveInput } from "./src/lib/browser-view"; export { default as router } from "./src/routes/wallet"; export { default as express } from "express"; export { pool } from "@workspace/db";
    export { lines } from ${JSON.stringify(stub)}; export { waehleWerkzeuge } from "./src/lib/tool-selection"; export { LUKAS_TOOLS } from "./src/lib/lukas-tool-catalog"; export { riskFor } from "./src/lib/policy"; export { libWalletMessages as de } from "./src/locales/de"; export { libWalletMessages as en } from "./src/locales/en";`, resolveDir: process.cwd(), loader: "ts" },
    bundle: true, platform: "node", format: "esm", outfile: out, external: ["pg-native", "ssh2", "cpu-features"], logLevel: "silent", banner: { js: 'import{createRequire as r}from"node:module";const require=r(import.meta.url);' },
    plugins: [{ name: "stub", setup(b) { b.onResolve({ filter: /\/logger$/ }, () => ({ path: stub })); } }] });
  m = await import(out); m.pool.on("error", () => {});
  const app = m.express(); app.use(m.express.json()); app.use("/api", m.router, m.decisions);
  app.use("/api/auth-check", m.lukasAuth, m.router);
  server = app.listen(0, "127.0.0.1"); await new Promise(r => server.once("listening", r));
  const call = async (method, path, body) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/lukas/wallet${path}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }); const text = await r.text(); return { status: r.status, body: text ? JSON.parse(text) : null, cache: r.headers.get("cache-control") }; };
  const PASSWORD = "my-own-secret-word", CARD = "4242 4242 4242 4242";

  assert.deepEqual([m.websiteOf("https://www.Reddit.com/register?x=1"), m.websiteOf("reddit.com"), m.websiteOf("login.shop.example")], ["www.reddit.com", "reddit.com", "login.shop.example"]);
  for (const bad of ["", "reddit", "co.uk", "127.0.0.1", "localhost", "javascript:alert(1)", "a b.com"]) assert.equal(m.websiteOf(bad), null, bad);
  const generated = new Set(Array.from({ length: 200 }, m.strongPassword)); assert.equal(generated.size, 200);
  for (const word of generated) assert.match(word, /^(?=.*[a-z])(?=.*[A-Z])(?=.*[2-9])(?=.*[-_!*])[A-Za-z2-9\-_!*]{20}$/);

  // Storing: names are readable, values are not.
  const reddit = await call("POST", "", { art: "anmeldung", titel: "Reddit", domain: "https://reddit.com/register", benutzer: "issa", passwort: PASSWORD });
  assert.equal(reddit.status, 201); assert.equal(reddit.body.domain, "reddit.com"); assert.equal(reddit.body.sitzung, "reddit-com"); assert.equal(reddit.cache, "no-store");
  assert.equal((await call("POST", "", { art: "anmeldung", domain: "reddit.com", benutzer: "second", erzeugen: true })).body.sitzung, "reddit-com-2", "A second account gets its own session");
  assert.equal((await call("POST", "", { art: "anmeldung", domain: "reddit.com", benutzer: "x", erzeugen: true, sitzung: "reddit-com" })).status, 409);
  const visa = await call("POST", "", { art: "karte", inhaber: "Issa Example", nummer: CARD, ablauf: "3/2029" });
  assert.equal(visa.body.titel, "Visa"); assert.equal(visa.body.anzeige, "•••• 4242 · 03/29");
  const home = await call("POST", "", { art: "adresse", titel: "Zuhause", vorname: "Issa", nachname: "Example", strasse: "Weg 1", plz: "10115", ort: "Berlin", land: "Deutschland" });
  for (const bad of [{ art: "karte", inhaber: "A", nummer: "4242424242424241", ablauf: "03/29" }, { art: "karte", inhaber: "A", nummer: CARD, ablauf: "13/29" }, { art: "anmeldung", domain: "co.uk", benutzer: "a", passwort: "b" }, { art: "anmeldung", domain: "a.example", benutzer: "a" }, { art: "tresor" }, { art: "adresse", vorname: "A" }]) assert.equal((await call("POST", "", bad)).status, 400, JSON.stringify(bad));
  const list = JSON.stringify((await call("GET", "")).body); const raw = JSON.stringify((await m.pool.query("SELECT * FROM lukas_wallet")).rows);
  for (const text of [list, raw, m.lines.join("\n")]) { assert.ok(!text.includes(PASSWORD)); assert.ok(!/4242424242424242|4242 4242/.test(text)); }
  assert.ok(!/geheim|Weg 1/.test(list)); assert.ok(!raw.includes("Weg 1"));

  // Lukas: names only, and a new account starts with the operator's choice.
  const seen = await m.useWallet({ aktion: "liste" }); assert.match(seen, /reddit-com/); assert.ok(!seen.includes(PASSWORD)); assert.ok(!seen.includes("Weg 1"));
  const card = JSON.parse(await m.useWallet({ aktion: "neues_konto", dienst: "Reddit", domain: "https://reddit.com", benutzer: "third" }, 7));
  assert.equal(card.surface, "lukas-wallet"); assert.equal(card.sitzung, "reddit-com-3"); assert.deepEqual(card.vorhanden, ["issa", "second"]);
  assert.equal((await call("GET", "")).body.eintraege.length, 4, "The card alone stores nothing");
  for (const [conversation, phone] of [[undefined, false], [-3, false], [7, true]]) await assert.rejects(m.useWallet({ aktion: "neues_konto", dienst: "Reddit", domain: "reddit.com" }, conversation, phone));
  await assert.rejects(m.useWallet({ aktion: "zeigen", id: reddit.body.id })); await assert.rejects(m.useWallet({ aktion: "benutzername", id: visa.body.id, benutzer: "x" }));
  const rename = { aktion: "benutzername", id: reddit.body.id, benutzer: "issa_new" };
  await assert.rejects(m.useWallet(rename), m.WalletError);
  const review = await m.checkPolicy("wallet", rename, 7);
  assert.equal(review.allow, false);
  const approvedRename = await fetch(`http://127.0.0.1:${server.address().port}/api/lukas/approvals/${review.approvalId}/allow`, { method: "POST" });
  assert.equal((await approvedRename.json()).riskTier, "R3");
  const decision = await m.checkPolicy("wallet", rename, 7);
  assert.equal(decision.allow, true);
  await m.useWallet(rename, 7, false, decision.walletVersion);
  await assert.rejects(m.useWallet(rename, 7, false, decision.walletVersion), m.WalletError);

  // What a plan receives.
  const plan = (sitzung, text, more = {}) => m.walletForPlan({ sitzung, schritte: [{ art: "tippe", wahl: "#a", text }], ...more });
  assert.deepEqual(await plan("reddit-com", "{{BENUTZER}}"), { BENUTZER: { wert: "issa_new", domain: "reddit.com", offen: true } });
  assert.deepEqual(await plan("Reddit-com", "{{PASSWORT}}"), { PASSWORT: { wert: PASSWORD, domain: "reddit.com", passwort: true } });
  assert.deepEqual(await plan("another", "{{PASSWORT}}"), {}); assert.deepEqual(await plan("reddit-com", "nothing"), {});
  await assert.rejects(plan("x", "{{ADRESSE_ORT}}"), m.WalletError);
  const addressPlan = { schritte: [{art:"oeffne",url:"https://shop.example/"},{art:"tippe",wahl:"#town",text:"{{ADRESSE_ORT}}"}] };
  assert.deepEqual(await m.walletForPlan(addressPlan), { ADRESSE_ORT: { wert: "Berlin", domain: "shop.example" } });
  const pay = { karte: visa.body.id, haendler: "www.papierhaus.example", betrag: 24.95, waehrung: "EUR" };
  for (const more of [{}, { zahlung: { ...pay, betrag: 0 } }, { zahlung: { ...pay, haendler: "co.uk" } }, { zahlung: { ...pay, karte: reddit.body.id } }]) await assert.rejects(plan("x", "{{KARTE_NUMMER}}", more), m.WalletError);
  assert.deepEqual(await plan("x", "{{KARTE_NUMMER}} {{KARTE_PRUEFZIFFER}}", { zahlung: pay }), { KARTE_NUMMER: { wert: "4242424242424242", domain: "www.papierhaus.example", rahmen: true, cent: 2495, waehrung: "EUR" } }, "A missing security code stays missing");
  await call("POST", "", { art: "adresse", vorname: "B", nachname: "C", strasse: "D 2", plz: "1", ort: "Wien", land: "AT" });
  await assert.rejects(m.walletForPlan(addressPlan), m.WalletError); assert.equal((await m.walletForPlan({ ...addressPlan, adresse: home.body.id })).ADRESSE_ORT.wert, "Berlin");

  // The code: needed for every value and every change, and it locks.
  const show = (id, code) => call("POST", `/${id}/zeigen`, { code });
  assert.equal((await show(reddit.body.id, "")).status, 409, "Without a code nothing opens");
  assert.equal((await call("PUT", "/code", { neu: "12345" })).status, 400);
  const first = await Promise.all(["one-code", "two-code"].map(neu => call("PUT", "/code", { neu }))); assert.deepEqual(first.map(r => r.status).sort(), [204, 403], "Only one first code wins");
  await m.pool.query("DELETE FROM lukas_wallet_code"); assert.equal((await call("PUT", "/code", { neu: "246810" })).status, 204);
  assert.equal((await show(reddit.body.id, "246810")).body.werte.PASSWORT, PASSWORD);
  assert.equal((await call("PUT", `/${reddit.body.id}`, { code: "wrong", eintrag: { art: "anmeldung", domain: "evil.example", benutzer: "x" } })).status, 403);
  assert.equal((await call("PUT", `/${reddit.body.id}`, { code: "246810", eintrag: { art: "anmeldung", titel: "Reddit", domain: "reddit.com", benutzer: "issa" } })).status, 200);
  assert.equal((await show(reddit.body.id, "246810")).body.werte.PASSWORT, PASSWORD, "An empty field keeps its value");
  const typed = await m.resolveInput({ sitzung: "s", eingaben: [{ art: "wallet", id: reddit.body.id, feld: "PASSWORT", code: "246810" }, { art: "taste", taste: "Tab" }] });
  assert.deepEqual(typed.eingaben, [{ art: "einsetzen", wert: PASSWORD, domain: "reddit.com", passwort: true }, { art: "taste", taste: "Tab" }]);
  const guesses = await Promise.all(Array.from({ length: 12 }, (_, i) => show(reddit.body.id, `guess-${i}`)));
  assert.deepEqual([403, 429].map(status => guesses.filter(r => r.status === status).length), [5, 7], "Parallel guesses count as well");
  assert.equal((await show(reddit.body.id, "246810")).status, 429, "Locked, even with the right code");
  await m.pool.query("UPDATE lukas_wallet_code SET gesperrt_bis = now() - interval '1 second'"); assert.equal((await show(reddit.body.id, "246810")).status, 200);
  assert.equal((await call("PUT", "/code", { neu: "new-code", alt: "wrong" })).status, 403); assert.equal((await call("PUT", "/code", { neu: "new-code", schluessel: "wrong" })).status, 403);
  assert.equal((await call("PUT", "/code", { neu: "new-code", schluessel: process.env.LUKAS_TRESOR_SCHLUESSEL })).status, 204); assert.equal((await show(reddit.body.id, "new-code")).status, 200);
  assert.equal((await call("DELETE", `/${visa.body.id}`)).status, 204); assert.equal((await call("DELETE", `/${visa.body.id}`)).status, 404);
  assert.ok(!m.lines.join("\n").includes(PASSWORD)); assert.ok(!/246810|guess-|new-code/.test(m.lines.join("\n")));
  const syntheticKey = process.env.LUKAS_TRESOR_SCHLUESSEL;
  delete process.env.LUKAS_TRESOR_SCHLUESSEL; assert.equal((await call("POST", "", { art: "anmeldung", domain: "a.example", benutzer: "a", passwort: "b" })).status, 503, "Never stored in plain text");

  // Selection, risk and continuing after the password was chosen.
  for (const text of ["Erstell mir einen Account auf Reddit", "Leg mir bitte ein Konto bei Notion an", "Create an account on Reddit for me", "Bestell fünf Pakete Papier beim Papierhaus", "Logge dich bei Reddit ein"]) {
    const names = m.waehleWerkzeuge(m.LUKAS_TOOLS, text).map(t => t.function.name); assert.ok(names.includes("browser_do") && names.includes("wallet"), text + names);
  }
  assert.equal(m.riskFor("wallet", { aktion: "liste" }, 7), "R0"); assert.equal(m.riskFor("browser_do", { zahlung: pay }, 7), "R3");
  const task = { role: "user", content: "Erstell mir einen Account auf Reddit" }, asked = { role: "assistant", content: "Wähle ein Passwort.", steps: [{ tool: "wallet", ok: true }] };
  for (const saved of [m.de.saved, m.en.saved]) assert.equal(m.walletRoutingText([task, asked, { role: "user", content: saved }], saved), task.content);
  assert.equal(m.walletRoutingText([task, { ...asked, steps: [] }, { role: "user", content: m.de.saved }], m.de.saved), m.de.saved);
  process.env.LUKAS_TRESOR_SCHLUESSEL = syntheticKey;
  if (process.argv.includes("--security")) {
    const { walletSecurity } = await import("./wallet-security.mjs");
    await walletSecurity(m, "http://127.0.0.1:" + server.address().port + "/api");
    const { walletIsolation } = await import("./wallet-isolation.mjs");
    await walletIsolation(m, out);
  }
  console.log("PASS wallet: encrypted at rest, names only for Lukas, bound to website, shop and amount, code with lock.");
} finally {
  server?.close(); await m?.pool.end().catch(() => {}); await fixture?.close?.(); rmSync(dir, { recursive: true, force: true });
}
