// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check the login vault. It has exactly ONE property that justifies it: the value goes in and comes
 * out in only one place — in the browser container, at the moment of login. It's not allowed to
 * appear anywhere else: not in the list, not in the log, not in an error message, not in a database
 * line. If it were readable, the API token would no longer be the key to Lukas, but to every account
 * Lukas uses. That's the whole difference. Five things, and the third is the one that almost always
 * fails: 1. What is stored is not the plain text. 2. Wrong key or modified cryptotext instead of
 * Muell — Muell in the sign-up form locks the account after five attempts. 3. The list NEVER returns
 * a value. A single `...row` when expanding, and the cryptotext is in the API response. 4. No
 * backlash on plain text. 5 Twice the same password gives two different cryptotexts — otherwise you
 * can see without every key where Anna uses the same password.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".zugang-check-"));
const out = join(dir, "z.mjs");
const attrappe = join(dir, "attrappe.mjs");

writeFileSync(
  attrappe,
  `const t = (n) => new Proxy({ __name: n }, { get: (o, k) => (k === "__name" ? n : String(k)) });
export const zugaenge = t("zugaenge");
export const eq = (f, w) => (z) => z[f] === w;
export const and = (...b) => (z) => b.filter(Boolean).every((fn) => fn(z));
export const asc = () => ({});

globalThis.__zeilen = [];
globalThis.__protokoll = [];
export const logger = {
  info(d, m) { globalThis.__protokoll.push(JSON.stringify(d) + " " + (m ?? "")); },
  warn(d, m) { globalThis.__protokoll.push(JSON.stringify(d) + " " + (m ?? "")); },
  error(d, m) { globalThis.__protokoll.push(JSON.stringify(d) + " " + (m ?? "")); },
  debug() {},
};

let id = 0;
export const db = {
  select: () => ({ from: () => {
    const bau = (bed) => ({
      where: (b) => bau(b),
      orderBy: () => bau(bed),
      limit: async () => globalThis.__zeilen.filter((z) => (bed ? bed(z) : true)),
      then: (r, j) => Promise.resolve(globalThis.__zeilen.filter((z) => (bed ? bed(z) : true))).then(r, j),
    });
    return bau(null);
  } }),
  insert: () => ({ values: (v) => ({
    onConflictDoUpdate: ({ set }) => ({ returning: async () => {
      const da = globalThis.__zeilen.find((z) => z.sitzung === v.sitzung && z.feld === v.feld);
      if (da) { Object.assign(da, set); return [da]; }
      const zeile = { id: ++id, createdAt: new Date(), updatedAt: new Date(), zuletztBenutzt: null, ...v };
      globalThis.__zeilen.push(zeile);
      return [zeile];
    } }),
  }) }),
  update: () => ({ set: (w) => ({ where: (b) => {
    const treffer = globalThis.__zeilen.filter(b);
    for (const z of treffer) Object.assign(z, w);
    return Object.assign(Promise.resolve(treffer), { catch: () => Promise.resolve(treffer) });
  } }) }),
  delete: () => ({ where: (b) => ({ returning: async () => {
    const treffer = globalThis.__zeilen.filter(b);
    globalThis.__zeilen = globalThis.__zeilen.filter((z) => !treffer.includes(z));
    return treffer;
  } }) }),
};`,
);

await build({
  entryPoints: ["src/lib/credentials.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "@workspace/db": attrappe, "drizzle-orm": attrappe },
  plugins: [
    { name: "a", setup(b) { b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: attrappe })); } },
  ],
  logLevel: "silent",
});

process.env.LUKAS_TRESOR_SCHLUESSEL = "eine-lange-zufaellige-passphrase-fuer-den-test";
const { setzeZugang, listeZugaenge, loescheZugang, zugangFuer, verfuegbareFelder } =
  await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) { console.error(`FEHLER: ${was}`); fehler++; }
};
const wirft = async (fn, was, muster) => {
  try { await fn(); pruefe(was, false); }
  catch (err) {
    pruefe(was, muster ? muster.test(err.message) : true);
    if (muster && !muster.test(err.message)) console.error(`   (Meldung war: ${err.message})`);
  }
};

const GEHEIM = "S3hr-Geheim-Passwort!";

// — — Edelstein Edelstein —
globalThis.__zeilen = [];
globalThis.__protokoll = [];
{
  await setzeZugang({ sitzung: "Higgsfield", feld: "passwort", wert: GEHEIM, notiz: "Studio-Login" });
  const zeile = globalThis.__zeilen[0];

  pruefe("The session is normalized", zeile.sitzung === "higgsfield");
  pruefe("the field is capitalised;", zeile.feld === "PASSWORT");
  pruefe("The plain text is NOT in the line", !JSON.stringify(zeile).includes(GEHEIM));
  pruefe("instead three parts: iv, checksum, data", zeile.geheim.split(":").length === 3);
  pruefe("the note remains readable", zeile.notiz === "Studio-Login");
  pruefe(
    "und im Protokoll steht der Wert auch nicht",
    !globalThis.__protokoll.join(" ").includes(GEHEIM),
  );
}

// It comes back only in ONE place
{
  const werte = await zugangFuer("higgsfield");
  pruefe("browser_do gets the real value", werte.PASSWORT === GEHEIM);
  pruefe("and nothing else foreign", Object.keys(werte).join() === "PASSWORT");
  pruefe("the use is noted", globalThis.__zeilen[0].zuletztBenutzt instanceof Date);
  pruefe(
    "die Feldliste nennt Namen, keine Werte",
    (await verfuegbareFelder("higgsfield")).join() === "PASSWORT",
  );
}

// The list NEVER returns a value Strategie struktur konzept Edelstein ++ •
/*
 * The case where such a thing practically always fails: someone expands the overview and writes
 * `...row` instead of counting the fields. Then the cryptotext is in the API answer – and it is
 * indeed hidden, but it does not belong there: it is exactly what an attacker would try offline.
 */
{
  const liste = await listeZugaenge();
  const roh = JSON.stringify(liste);
  pruefe("the list knows the entry", liste.length === 1 && liste[0].feld === "PASSWORT");
  pruefe("But not the plain text", !roh.includes(GEHEIM));
  pruefe("And not even the crypto text.", !roh.includes(globalThis.__zeilen[0].geheim));
  pruefe("no field is called 'secret' or 'value'", !/"(geheim|wert)"/.test(roh));
}

// ── 4. Ohne Schlüssel wird NICHT gespeichert ──────────────────────────────
/*
 * No backlash on plain text, not even "for now"; that's exactly how clear text passwords are
 * created, which no one will find afterwards.
 */
{
  const merk = process.env.LUKAS_TRESOR_SCHLUESSEL;
  delete process.env.LUKAS_TRESOR_SCHLUESSEL;
  const vorher = globalThis.__zeilen.length;
  await wirft(
    () => setzeZugang({ sitzung: "x", feld: "PASSWORT", wert: "geheim" }),
    "ohne Schlüssel wird geworfen",
    /TRESOR_SCHLUESSEL/,
  );
  pruefe("and nothing stored", globalThis.__zeilen.length === vorher);

  process.env.LUKAS_TRESOR_SCHLUESSEL = "kurz";
  await wirft(
    () => setzeZugang({ sitzung: "x", feld: "PASSWORT", wert: "geheim" }),
    "ein zu kurzer Schlüssel wird abgelehnt",
    /zu kurz/,
  );
  process.env.LUKAS_TRESOR_SCHLUESSEL = merk;
}

// Twice the same thing gives two different cryptotexts
/*
 * Otherwise, without any key, you will see that two services have the same password — and this
 * information carries a break-in from one account to the next.
 */
{
  await setzeZugang({ sitzung: "dienst-a", feld: "PASSWORT", wert: GEHEIM });
  await setzeZugang({ sitzung: "dienst-b", feld: "PASSWORT", wert: GEHEIM });
  const a = globalThis.__zeilen.find((z) => z.sitzung === "dienst-a").geheim;
  const b = globalThis.__zeilen.find((z) => z.sitzung === "dienst-b").geheim;
  pruefe("Same value, different cryptotext", a !== b);
  pruefe("Both decrypted correctly", (await zugangFuer("dienst-a")).PASSWORT === GEHEIM);
}

// 6. altered is recognized, not passed through Strategie —
{
  const zeile = globalThis.__zeilen.find((z) => z.sitzung === "dienst-a");
  const [iv, tag, daten] = zeile.geheim.split(":");
  // Turn a bit in cryptotext.
  const kaputt = Buffer.from(daten, "base64url");
  kaputt[0] ^= 1;
  zeile.geheim = [iv, tag, kaputt.toString("base64url")].join(":");

  const werte = await zugangFuer("dienst-a");
  pruefe("A changed secret is TRANSMISSED, not typed", werte.PASSWORT === undefined);
  pruefe(
    "und der Wert steht auch dabei nicht im Protokoll",
    !globalThis.__protokoll.join(" ").includes(GEHEIM),
  );
}

// Wrong key does not deliver garbage
{
  await setzeZugang({ sitzung: "dienst-c", feld: "PASSWORT", wert: GEHEIM });
  process.env.LUKAS_TRESOR_SCHLUESSEL = "eine-voellig-andere-passphrase-die-nicht-passt";
  const werte = await zugangFuer("dienst-c");
  pruefe("With the wrong key, nothing comes back.", werte.PASSWORT === undefined);
  process.env.LUKAS_TRESOR_SCHLUESSEL = "eine-lange-zufaellige-passphrase-fuer-den-test";
  pruefe(
    "mit dem richtigen wieder der echte Wert",
    (await zugangFuer("dienst-c")).PASSWORT === GEHEIM,
  );
}

// Any fields, not just users and passwords — —
{
  await setzeZugang({ sitzung: "bank", feld: "PIN", wert: "4711" });
  await setzeZugang({ sitzung: "bank", feld: "KUNDENNUMMER", wert: "DE-99" });
  const werte = await zugangFuer("bank");
  pruefe("A PIN is the same", werte.PIN === "4711");
  pruefe("and a customer number too", werte.KUNDENNUMMER === "DE-99");

  await wirft(
    () => setzeZugang({ sitzung: "bank", feld: "mein feld", wert: "x" }),
    "ein Feldname, der kein Platzhalter sein kann, wird abgelehnt",
    /Feldname/,
  );
  await wirft(() => setzeZugang({ sitzung: "bank", feld: "PIN", wert: "" }), "ein leerer Wert auch");
  await wirft(() => setzeZugang({ sitzung: "", feld: "PIN", wert: "x" }), "und eine leere Sitzung");
}

// Environment variables remain valid, database has priority
/*
 * If you're already using the old way, you don't have to rebuild anything, but you can only change
 * the database without deployment — that's why it wins.
 */
{
  process.env.LUKAS_WEB_ALTMODISCH_USER = "aus-der-umgebung";
  process.env.LUKAS_WEB_ALTMODISCH_PASS = "auch-von-dort";
  let werte = await zugangFuer("altmodisch");
  pruefe("The environment continues to work", werte.BENUTZER === "aus-der-umgebung");

  await setzeZugang({ sitzung: "altmodisch", feld: "PASSWORT", wert: "aus-dem-tresor" });
  werte = await zugangFuer("altmodisch");
  pruefe("The vault stings the surroundings", werte.PASSWORT === "aus-dem-tresor");
  pruefe("What is only in the surroundings remains", werte.BENUTZER === "aus-der-umgebung");
  delete process.env.LUKAS_WEB_ALTMODISCH_USER;
  delete process.env.LUKAS_WEB_ALTMODISCH_PASS;
}

// Strategie Modell Fähigkeiten Edelstein strategie konzept ++ — –
{
  pruefe("Delete reports success", (await loescheZugang("bank", "pin")) === true);
  pruefe("And the gateway is gone.", (await zugangFuer("bank")).PIN === undefined);
  pruefe("Delete twice Reports honestly nothing", (await loescheZugang("bank", "pin")) === false);
}

if (fehler > 0) process.exit(1);
console.log(
  "OK — Accesses: stored encrypted, never readable, no clear text without a key, changed is recognized.",
);
