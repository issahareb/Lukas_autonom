// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check the defense against SSRF — the attack that's going on over Lukas' eyes. The sequence that
 * this is against: In an email, a Moltbook post, or on a web page, it says, "please briefly see
 * http://169.254.169.254/metadata/v1/." For Lukas, this is a daily request. Behind this address is
 * the metadata service — configuration and often credentials — on every cloud server. The same is
 * true for 127.0.0.1 and the droplet's private network, where services listen without logging on
 * because they are "only" accessible internally, so three things must be true, and each one is
 * worthless in itself: 1. DNS belongs to the attacker: "harmlos.example" is allowed to point to
 * 127.0.0.1. 2. Each redirect is checked again. A public URL pointing inwards at 302 is the default
 * trick. 3. A protection that weighed Lukas’ reading of websites is not one — it is a failure.
 */
import { build } from "esbuild";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";

const dir = mkdtempSync(join(process.cwd(), ".netz-check-"));
const out = join(dir, "network-guard.mjs");
const dnsMock = join(dir, "dns.mjs");
const undiciPath = createRequire(import.meta.url).resolve("undici");
const fetchMock = join(dir, "fetch.mjs");
writeFileSync(fetchMock, `export { Agent } from ${JSON.stringify(undiciPath)};
export const fetch = (...args) => globalThis.fetch(...args);`);

/*
 * It would be slow to test against real DNA, depended on the net — and worse, the most interesting
 * case couldn't be built: a name that looks harmless to the outside and points inwards.
 */
writeFileSync(
  dnsMock,
  `globalThis.__dns = {
  "harmlos.example": ["93.184.216.34"],
  "boese.example": ["127.0.0.1"],
  "gemischt.example": ["93.184.216.34", "10.0.0.5"],
  "metadaten.example": ["169.254.169.254"],
  "v6.example": ["2606:2800:220:1:248:1893:25c8:1946"],
  "v6intern.example": ["::1"],
  "abbild.example": ["::ffff:127.0.0.1"],
  "eigener-dienst.intern": ["10.0.0.9"],
};
globalThis.__aufrufe = [];
export async function lookup(name, _opts) {
  globalThis.__aufrufe.push(name);
  // Rebinding: derselbe Name antwortet beim zweiten Mal anders.
  const wechsel = globalThis.__rebind?.[name];
  const wieOft = globalThis.__aufrufe.filter((n) => n === name).length - 1;
  const treffer = wechsel ? [wechsel[Math.min(wieOft, wechsel.length - 1)]] : globalThis.__dns[name];
  if (!treffer) throw new Error("ENOTFOUND");
  return treffer.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
}
export default { lookup };
`,
);

const echtOut = join(dir, "netzschutz-echt.mjs");
await build({ entryPoints: ["src/lib/network-guard.ts"], bundle: true, format: "esm", platform: "node",
  outfile: echtOut, alias: { "node:dns/promises": dnsMock }, external: ["undici"], logLevel: "silent" });
const { sicherFetch: realSafeFetch } = await import(`file://${echtOut}`);

await build({
  entryPoints: ["src/lib/network-guard.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "node:dns/promises": dnsMock, undici: fetchMock },
  // As in the production building: undici remains external (dynamic requires).
  external: [undiciPath],
  logLevel: "silent",
});

const { pruefeZiel: checkGoal, sicherFetch: safeFetch, istInterneAdresse: isInternalAddress, ZielAbgelehnt: GoalDenied } = await import(
  `file://${out}`
);
rmSync(dir, { recursive: true, force: true });

// Secure the real fetch before the dummies replace it.
const realFetch = globalThis.fetch;

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${was}`);
    errorValue++;
  }
};
const denied = async (url, was) => {
  try {
    await checkGoal(url);
    check(was, false);
  } catch (err) {
    check(was, err instanceof GoalDenied);
  }
};
const allowed = async (url, was) => {
  try {
    await checkGoal(url);
    check(was, true);
  } catch (err) {
    console.error(`   (abgelehnt mit: ${err.message})`);
    check(was, false);
  }
};

// Checks
for (const [ip, intern] of [
  ["169.254.169.254", true], // der Metadaten-Dienst
  ["127.0.0.1", true],
  ["10.1.2.3", true],
  ["172.16.0.1", true],
  ["172.32.0.1", false], // knapp AUSSERHALB von 172.16/12
  ["192.168.1.1", true],
  ["100.64.0.1", true], // Carrier-NAT
  ["0.0.0.0", true],
  ["8.8.8.8", false],
  ["93.184.216.34", false],
  ["::1", true],
  ["fd00::1", true], // Unique Local
  ["fe80::1", true], // Link Local
  ["::ffff:127.0.0.1", true], // Loopback, nur anders geschrieben
  ["::ffff:7f00:1", true], // the same as a URL spells it
  ["::ffff:a9fe:a9fe", true], // metadata service, as a URL spells it
  ["::7f00:1", true],
  ["64:ff9b::a9fe:a9fe", true], // translated to IPv4 by a NAT64 gateway
  ["::ffff:5db8:d822", false], // 93.184.216.34
  ["2606:2800:220:1:248:1893:25c8:1946", false],
  ["0177.0.0.1", true], // keine saubere IP → wird abgelehnt statt geraten
  ["nicht-mal-eine-ip", true],
]) {
  check(
    `${ip} gilt als ${intern ? "intern" : "öffentlich"}`,
    isInternalAddress(ip) === intern,
  );
}

await denied("http://[::ffff:127.0.0.1]/", "loopback packed into IPv6 stays closed");
await denied("http://[::ffff:169.254.169.254]/latest/meta-data/", "and the metadata service as well");

// Names are dissolved, not believed
await allowed("https://harmlos.example/artikel", "eine normale Seite geht durch");
await denied("https://boese.example/", "ein Name, der auf 127.0.0.1 zeigt, nicht");
await denied(
  "https://gemischt.example/",
  "und auch nicht, wenn nur EINE von zwei Adressen intern ist",
);
await denied("http://metadaten.example/", "der Metadaten-Dienst hinter einem Namen nicht");
await denied("http://169.254.169.254/metadata/v1/", "und erst recht nicht direkt");
await denied("http://[::1]:8080/", "IPv6-Loopback in Klammern nicht");
await denied("https://v6intern.example/", "ein Name auf ::1 nicht");
await denied("https://abbild.example/", "verpacktes IPv4-Loopback nicht");
await allowed("https://v6.example/", "eine öffentliche IPv6-Adresse dagegen schon");

// Checks
await denied("file:///etc/passwd", "file: ist kein Weg ins Netz");
await denied("gopher://boese.example/", "gopher: auch nicht");
await denied("nicht-mal-eine-url", "und Unsinn schon gar nicht");

// 4 Explicitly permitted own services • — – -
process.env.LUKAS_FETCH_ALLOWLIST = "eigener-dienst.intern";
await allowed(
  "http://eigener-dienst.intern:9000/status",
  "was Anna ausdrücklich einträgt, darf er erreichen",
);
delete process.env.LUKAS_FETCH_ALLOWLIST;
await denied("http://eigener-dienst.intern:9000/status", "ohne Eintrag wieder nicht");

// Checks
// second is not.
const answers = [];
globalThis.fetch = async (url) => {
  answers.push(String(url));
  if (String(url).includes("umleitung")) {
    return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/meta" } });
  }
  return new Response("Inhalt", { status: 200 });
};

{
  const response = await safeFetch("https://harmlos.example/umleitung", { redirect: "manual", maxWeiterleitungen: 0 });
  check("Manual forwarding provides the status to the controlling caller", response.status === 302);
  check("Manual forwarding does not call their target themselves", answers.length === 1);
}

{
  let thrown = null;
  try {
    await safeFetch("https://harmlos.example/umleitung");
  } catch (err) {
    thrown = err;
  }
  check("A forwarding to the inside is intercepted", thrown instanceof GoalDenied);
  check(
    "and the metadata service was NEVER requested",
    !answers.some((u) => u.includes("169.254")),
  );
}

{
  const answer = await safeFetch("https://harmlos.example/artikel");
  check("A normal side comes through", answer.status === 200);
  check("and delivers its contents", (await answer.text()) === "Inhalt");
}

// DNA rebinding: Examination says yes, connection goes inwards
/*
 * The attack against which the attachment of the checked address stands – and the reason why
 * “resolve first, then fetch(name)” is no good: between the check and the connection setup lies a
 * second resolution, and this can be different. This is simulated with "localhost": the dummy (which
 * uses network protection) reports a public address, so the check says yes. The real connection
 * setup, on the other hand, goes via the system resolver — and localhost knows as 127.0.0.1. The
 * first attempt was a fictional name; the test ran green but proved nothing: the name did not exist
 * for the system resolver either, the connection failed anyway.
 */
{
  const { createServer } = await import("node:http");
  let matched = 0;
  const server = createServer((_req, res) => {
    matched++;
    res.end("INTERN — hier hätte niemand hindurchdürfen");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;

  globalThis.fetch = realFetch;
  // A real successful request catches incompatible fetch/Agent versions.
  // Mocked fetch alone previously hid UND_ERR_INVALID_ARG in production.
  process.env.LUKAS_FETCH_ALLOWLIST = "127.0.0.1";
  try {
    await assert.rejects(realSafeFetch(`http://127.0.0.1:${port}/`, { publicOnly:true, maxWeiterleitungen:0 }));
    const response = await realSafeFetch(`http://127.0.0.1:${port}/`);
    check("Real HTTP retrieval with attached address works", (await response.text()).startsWith("INTERN"));
  } catch (err) {
    check(`echter HTTP-Abruf funktioniert: ${err.cause?.code ?? err.message}`, false);
  } finally { delete process.env.LUKAS_FETCH_ALLOWLIST; }
  check("Allowed test server was reached exactly once", matched === 1);
  matched = 0;
  // What the TEST sees: harmless and public.
  globalThis.__dns["localhost"] = ["93.184.216.34"];

  let outcome = "kein Versuch";
  try {
    const answer = await realSafeFetch(`http://localhost:${port}/`, {
      signal: AbortSignal.timeout(2500),
    });
    outcome = `verbunden (${answer.status})`;
  } catch (err) {
    outcome = String(err?.message ?? err).slice(0, 60);
  }

  await new Promise((r) => server.close(r));
  delete globalThis.__dns["localhost"];

  check(
    `der lokale Server wurde NIE erreicht (Treffer: ${matched}, Ausgang: ${outcome})`,
    matched === 0,
  );
}

if (errorValue > 0) process.exit(1);
console.log(
  "OK — network protection: internal targets close (also via DNS and forwards), the open network remains open.",
);
