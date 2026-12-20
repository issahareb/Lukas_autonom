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
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";

const dir = mkdtempSync(join(process.cwd(), ".netz-check-"));
const out = join(dir, "network-guard.mjs");
const dnsAttrappe = join(dir, "dns.mjs");
const undiciPfad = createRequire(import.meta.url).resolve("undici");
const fetchAttrappe = join(dir, "fetch.mjs");
writeFileSync(fetchAttrappe, `export { Agent } from ${JSON.stringify(undiciPfad)};
export const fetch = (...args) => globalThis.fetch(...args);`);

/*
 * It would be slow to test against real DNA, depended on the net — and worse, the most interesting
 * case couldn't be built: a name that looks harmless to the outside and points inwards.
 */
writeFileSync(
  dnsAttrappe,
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
  outfile: echtOut, alias: { "node:dns/promises": dnsAttrappe }, external: ["undici"], logLevel: "silent" });
const { sicherFetch: echteSicherFetch } = await import(`file://${echtOut}`);

await build({
  entryPoints: ["src/lib/network-guard.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "node:dns/promises": dnsAttrappe, undici: fetchAttrappe },
  // As in the production building: undici remains external (dynamic requires).
  external: [undiciPfad],
  logLevel: "silent",
});

const { pruefeZiel, sicherFetch, istInterneAdresse, ZielAbgelehnt } = await import(
  `file://${out}`
);
rmSync(dir, { recursive: true, force: true });

// Secure the real fetch before the dummies replace it.
const echterFetch = globalThis.fetch;

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) {
    console.error(`FEHLER: ${was}`);
    fehler++;
  }
};
const abgelehnt = async (url, was) => {
  try {
    await pruefeZiel(url);
    pruefe(was, false);
  } catch (err) {
    pruefe(was, err instanceof ZielAbgelehnt);
  }
};
const erlaubt = async (url, was) => {
  try {
    await pruefeZiel(url);
    pruefe(was, true);
  } catch (err) {
    console.error(`   (abgelehnt mit: ${err.message})`);
    pruefe(was, false);
  }
};

// Strategie Strategie Modell Modell Edelstein Edelstein Protein —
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
  ["2606:2800:220:1:248:1893:25c8:1946", false],
  ["0177.0.0.1", true], // keine saubere IP → wird abgelehnt statt geraten
  ["nicht-mal-eine-ip", true],
]) {
  pruefe(
    `${ip} gilt als ${intern ? "intern" : "öffentlich"}`,
    istInterneAdresse(ip) === intern,
  );
}

// Names are dissolved, not believed ÷ Edelstein
await erlaubt("https://harmlos.example/artikel", "eine normale Seite geht durch");
await abgelehnt("https://boese.example/", "ein Name, der auf 127.0.0.1 zeigt, nicht");
await abgelehnt(
  "https://gemischt.example/",
  "und auch nicht, wenn nur EINE von zwei Adressen intern ist",
);
await abgelehnt("http://metadaten.example/", "der Metadaten-Dienst hinter einem Namen nicht");
await abgelehnt("http://169.254.169.254/metadata/v1/", "und erst recht nicht direkt");
await abgelehnt("http://[::1]:8080/", "IPv6-Loopback in Klammern nicht");
await abgelehnt("https://v6intern.example/", "ein Name auf ::1 nicht");
await abgelehnt("https://abbild.example/", "verpacktes IPv4-Loopback nicht");
await erlaubt("https://v6.example/", "eine öffentliche IPv6-Adresse dagegen schon");

// Strategie Edelstein konzept strategie ++ philosophie ÷ – — - -12
await abgelehnt("file:///etc/passwd", "file: ist kein Weg ins Netz");
await abgelehnt("gopher://boese.example/", "gopher: auch nicht");
await abgelehnt("nicht-mal-eine-url", "und Unsinn schon gar nicht");

// 4 Explicitly permitted own services • — – -
process.env.LUKAS_FETCH_ALLOWLIST = "eigener-dienst.intern";
await erlaubt(
  "http://eigener-dienst.intern:9000/status",
  "was Anna ausdrücklich einträgt, darf er erreichen",
);
delete process.env.LUKAS_FETCH_ALLOWLIST;
await abgelehnt("http://eigener-dienst.intern:9000/status", "ohne Eintrag wieder nicht");

// Strategie Edelstein Strategie — — —— — The standard trick: the first address is harmless, the
// second is not.
const antworten = [];
globalThis.fetch = async (url) => {
  antworten.push(String(url));
  if (String(url).includes("umleitung")) {
    return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/meta" } });
  }
  return new Response("Inhalt", { status: 200 });
};

{
  const response = await sicherFetch("https://harmlos.example/umleitung", { redirect: "manual", maxWeiterleitungen: 0 });
  pruefe("Manual forwarding provides the status to the controlling caller", response.status === 302);
  pruefe("Manual forwarding does not call their target themselves", antworten.length === 1);
}

{
  let geworfen = null;
  try {
    await sicherFetch("https://harmlos.example/umleitung");
  } catch (err) {
    geworfen = err;
  }
  pruefe("A forwarding to the inside is intercepted", geworfen instanceof ZielAbgelehnt);
  pruefe(
    "und der Metadaten-Dienst wurde NIE angefragt",
    !antworten.some((u) => u.includes("169.254")),
  );
}

{
  const antwort = await sicherFetch("https://harmlos.example/artikel");
  pruefe("A normal side comes through", antwort.status === 200);
  pruefe("and delivers its contents", (await antwort.text()) === "Inhalt");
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
  let getroffen = 0;
  const server = createServer((_req, res) => {
    getroffen++;
    res.end("INTERN — hier hätte niemand hindurchdürfen");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;

  globalThis.fetch = echterFetch;
  // A real successful request catches incompatible fetch/Agent versions.
  // Mocked fetch alone previously hid UND_ERR_INVALID_ARG in production.
  process.env.LUKAS_FETCH_ALLOWLIST = "127.0.0.1";
  try {
    const response = await echteSicherFetch(`http://127.0.0.1:${port}/`);
    pruefe("Real HTTP retrieval with attached address works", (await response.text()).startsWith("INTERN"));
  } catch (err) {
    pruefe(`echter HTTP-Abruf funktioniert: ${err.cause?.code ?? err.message}`, false);
  } finally { delete process.env.LUKAS_FETCH_ALLOWLIST; }
  pruefe("Allowed test server was reached exactly once", getroffen === 1);
  getroffen = 0;
  // What the TEST sees: harmless and public.
  globalThis.__dns["localhost"] = ["93.184.216.34"];

  let ausgang = "kein Versuch";
  try {
    const antwort = await echteSicherFetch(`http://localhost:${port}/`, {
      signal: AbortSignal.timeout(2500),
    });
    ausgang = `verbunden (${antwort.status})`;
  } catch (err) {
    ausgang = String(err?.message ?? err).slice(0, 60);
  }

  await new Promise((r) => server.close(r));
  delete globalThis.__dns["localhost"];

  pruefe(
    `der lokale Server wurde NIE erreicht (Treffer: ${getroffen}, Ausgang: ${ausgang})`,
    getroffen === 0,
  );
}

if (fehler > 0) process.exit(1);
console.log(
  "OK — network protection: internal targets close (also via DNS and forwards), the open network remains open.",
);
