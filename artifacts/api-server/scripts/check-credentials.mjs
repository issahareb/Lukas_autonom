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
const mock = join(dir, "attrappe.mjs");

writeFileSync(
  mock,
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
  alias: { "@workspace/db": mock, "drizzle-orm": mock },
  plugins: [
    { name: "a", setup(b) { b.onResolve({ filter: /(^|\/)logger$/ }, () => ({ path: mock })); } },
  ],
  logLevel: "silent",
});

process.env.LUKAS_TRESOR_SCHLUESSEL = "eine-lange-zufaellige-passphrase-fuer-den-test";
const { setzeZugang: setAccess, listeZugaenge: listCredentials, loescheZugang: deleteAccess, zugangFuer: accessFor, verfuegbareFelder: availableFields } =
  await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) { console.error(`FEHLER: ${was}`); errorValue++; }
};
const throws = async (fn, was, muster) => {
  try { await fn(); check(was, false); }
  catch (err) {
    check(was, muster ? muster.test(err.message) : true);
    if (muster && !muster.test(err.message)) console.error(`   (Meldung war: ${err.message})`);
  }
};

const SECRET = "S3hr-Geheim-Passwort!";

// — — Edelstein Edelstein —
globalThis.__zeilen = [];
globalThis.__protokoll = [];
{
  await setAccess({ sitzung: "Higgsfield", feld: "passwort", wert: SECRET, notiz: "Studio-Login" });
  const line = globalThis.__zeilen[0];

  check("The session is normalized", line.sitzung === "higgsfield");
  check("the field is capitalised;", line.feld === "PASSWORT");
  check("The plain text is NOT in the line", !JSON.stringify(line).includes(SECRET));
  check("instead three parts: iv, checksum, data", line.geheim.split(":").length === 3);
  check("the note remains readable", line.notiz === "Studio-Login");
  check(
    "und im Protokoll steht der Wert auch nicht",
    !globalThis.__protokoll.join(" ").includes(SECRET),
  );
}

// It comes back only in ONE place
{
  const values = await accessFor("higgsfield");
  check("browser_do gets the real value", values.PASSWORT === SECRET);
  check("and nothing else foreign", Object.keys(values).join() === "PASSWORT");
  check("the use is noted", globalThis.__zeilen[0].zuletztBenutzt instanceof Date);
  check(
    "die Feldliste nennt Namen, keine Werte",
    (await availableFields("higgsfield")).join() === "PASSWORT",
  );
}

// The list NEVER returns a value Strategie struktur konzept Edelstein ++ •
/*
 * The case where such a thing practically always fails: someone expands the overview and writes
 * `...row` instead of counting the fields. Then the cryptotext is in the API answer – and it is
 * indeed hidden, but it does not belong there: it is exactly what an attacker would try offline.
 */
{
  const list = await listCredentials();
  const raw = JSON.stringify(list);
  check("the list knows the entry", list.length === 1 && list[0].feld === "PASSWORT");
  check("But not the plain text", !raw.includes(SECRET));
  check("And not even the crypto text.", !raw.includes(globalThis.__zeilen[0].geheim));
  check("no field is called 'secret' or 'value'", !/"(geheim|wert)"/.test(raw));
}

// ── 4. Ohne Schlüssel wird NICHT gespeichert ──────────────────────────────
/*
 * No backlash on plain text, not even "for now"; that's exactly how clear text passwords are
 * created, which no one will find afterwards.
 */
{
  const remember = process.env.LUKAS_TRESOR_SCHLUESSEL;
  delete process.env.LUKAS_TRESOR_SCHLUESSEL;
  const before = globalThis.__zeilen.length;
  await throws(
    () => setAccess({ sitzung: "x", feld: "PASSWORT", wert: "geheim" }),
    "ohne Schlüssel wird geworfen",
    /TRESOR_SCHLUESSEL/,
  );
  check("and nothing stored", globalThis.__zeilen.length === before);

  process.env.LUKAS_TRESOR_SCHLUESSEL = "kurz";
  await throws(
    () => setAccess({ sitzung: "x", feld: "PASSWORT", wert: "geheim" }),
    "ein zu kurzer Schlüssel wird abgelehnt",
    /zu kurz/,
  );
  process.env.LUKAS_TRESOR_SCHLUESSEL = remember;
}

// Twice the same thing gives two different cryptotexts
/*
 * Otherwise, without any key, you will see that two services have the same password — and this
 * information carries a break-in from one account to the next.
 */
{
  await setAccess({ sitzung: "dienst-a", feld: "PASSWORT", wert: SECRET });
  await setAccess({ sitzung: "dienst-b", feld: "PASSWORT", wert: SECRET });
  const a = globalThis.__zeilen.find((z) => z.sitzung === "dienst-a").geheim;
  const b = globalThis.__zeilen.find((z) => z.sitzung === "dienst-b").geheim;
  check("Same value, different cryptotext", a !== b);
  check("Both decrypted correctly", (await accessFor("dienst-a")).PASSWORT === SECRET);
}

// 6. altered is recognized, not passed through Strategie —
{
  const line = globalThis.__zeilen.find((z) => z.sitzung === "dienst-a");
  const [iv, tag, data] = line.geheim.split(":");
  // Turn a bit in cryptotext.
  const broken = Buffer.from(data, "base64url");
  broken[0] ^= 1;
  line.geheim = [iv, tag, broken.toString("base64url")].join(":");

  const values = await accessFor("dienst-a");
  check("A changed secret is TRANSMISSED, not typed", values.PASSWORT === undefined);
  check(
    "und der Wert steht auch dabei nicht im Protokoll",
    !globalThis.__protokoll.join(" ").includes(SECRET),
  );
}

// Wrong key does not deliver garbage
{
  await setAccess({ sitzung: "dienst-c", feld: "PASSWORT", wert: SECRET });
  process.env.LUKAS_TRESOR_SCHLUESSEL = "eine-voellig-andere-passphrase-die-nicht-passt";
  const values = await accessFor("dienst-c");
  check("With the wrong key, nothing comes back.", values.PASSWORT === undefined);
  process.env.LUKAS_TRESOR_SCHLUESSEL = "eine-lange-zufaellige-passphrase-fuer-den-test";
  check(
    "mit dem richtigen wieder der echte Wert",
    (await accessFor("dienst-c")).PASSWORT === SECRET,
  );
}

// Any fields, not just users and passwords — —
{
  await setAccess({ sitzung: "bank", feld: "PIN", wert: "4711" });
  await setAccess({ sitzung: "bank", feld: "KUNDENNUMMER", wert: "DE-99" });
  const values = await accessFor("bank");
  check("A PIN is the same", values.PIN === "4711");
  check("and a customer number too", values.KUNDENNUMMER === "DE-99");

  await throws(
    () => setAccess({ sitzung: "bank", feld: "mein feld", wert: "x" }),
    "ein Feldname, der kein Platzhalter sein kann, wird abgelehnt",
    /Feldname/,
  );
  await throws(() => setAccess({ sitzung: "bank", feld: "PIN", wert: "" }), "ein leerer Wert auch");
  await throws(() => setAccess({ sitzung: "", feld: "PIN", wert: "x" }), "und eine leere Sitzung");
}

// Environment variables remain valid, database has priority
/*
 * If you're already using the old way, you don't have to rebuild anything, but you can only change
 * the database without deployment — that's why it wins.
 */
{
  process.env.LUKAS_WEB_ALTMODISCH_USER = "aus-der-umgebung";
  process.env.LUKAS_WEB_ALTMODISCH_PASS = "auch-von-dort";
  let values = await accessFor("altmodisch");
  check("The environment continues to work", values.BENUTZER === "aus-der-umgebung");

  await setAccess({ sitzung: "altmodisch", feld: "PASSWORT", wert: "aus-dem-tresor" });
  values = await accessFor("altmodisch");
  check("The vault stings the surroundings", values.PASSWORT === "aus-dem-tresor");
  check("What is only in the surroundings remains", values.BENUTZER === "aus-der-umgebung");
  delete process.env.LUKAS_WEB_ALTMODISCH_USER;
  delete process.env.LUKAS_WEB_ALTMODISCH_PASS;
}

// Strategie Modell Fähigkeiten Edelstein strategie konzept ++ — –
{
  check("Delete reports success", (await deleteAccess("bank", "pin")) === true);
  check("And the gateway is gone.", (await accessFor("bank")).PIN === undefined);
  check("Delete twice Reports honestly nothing", (await deleteAccess("bank", "pin")) === false);
}

if (errorValue > 0) process.exit(1);
console.log(
  "OK — Accesses: stored encrypted, never readable, no clear text without a key, changed is recognized.",
);
