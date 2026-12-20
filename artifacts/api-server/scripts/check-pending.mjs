// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check what lands on the front page as "waits for you." The one rule that matters is that a BACK-UP
 * permit must not appear there. "pending" just means that no one has decided — not that you CAN
 * still decide. Whoever offers it, lets Anna press "Allow", shows no mistake, and he thinks that
 * what is still open is done. Lukas waits for something that never comes. Two things that make the
 * difference in the company: - The number "total" counts the REALLY open, not the raw lines.
 * Otherwise, the front page says "9 permits," eight of which have expired — and you look for the
 * remaining eight until you give up. — Urgent first, then the oldest.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".wartet-check-"));
const out = join(dir, "w.mjs");
const attrappe = join(dir, "attrappe.mjs");

writeFileSync(
  attrappe,
  `const t = (n) => new Proxy({ __name: n }, { get: (o, k) => (k === "__name" ? n : String(k)) });
export const approvals = t("approvals");
export const meldungen = t("meldungen");
export const eq = (f, w) => (z) => z[f] === w;
export const and = (...b) => (z) => b.filter(Boolean).every((fn) => fn(z));
export const desc = (f) => ({ feld: String(f), richtung: -1 });
export const asc = (f) => ({ feld: String(f), richtung: 1 });
export const logger = { info(){}, warn(){}, error(){}, debug(){} };

globalThis.__freigaben = [];
globalThis.__meldungen = [];

const vergleiche = (ordnung) => (a, b) => {
  for (const o of ordnung) {
    const x = a[o.feld], y = b[o.feld];
    const wert = (v) => (v instanceof Date ? v.getTime() : v === true ? 1 : v === false ? 0 : v);
    const d = wert(x) < wert(y) ? -1 : wert(x) > wert(y) ? 1 : 0;
    if (d !== 0) return d * o.richtung;
  }
  return 0;
};

export const db = {
  select: () => ({ from: (tab) => {
    const alle = () => (tab.__name === "approvals" ? globalThis.__freigaben : globalThis.__meldungen);
    const bau = (bed, ordnung) => ({
      where: (b) => bau(b, ordnung),
      orderBy: (...o) => bau(bed, o),
      then: (r, e) => bau(bed, ordnung).limit(Infinity).then(r, e),
      limit: async (n) => {
        let r = alle().filter((z) => (bed ? bed(z) : true));
        if (ordnung?.length) r = [...r].sort(vergleiche(ordnung));
        return r.slice(0, n);
      },
    });
    return bau(null, null);
  } }),
};`,
);

await build({
  entryPoints: ["src/lib/pending.ts"],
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

const { wartendes } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) { console.error(`FEHLER: ${was}`); fehler++; }
};

const JETZT = Date.now();
const freigabe = (id, minutenBisAblauf, tool = "email_send") => ({
  id,
  tool,
  riskTier: "R3",
  argumentsPreview: `an: "kunde${id}@example.com"`,
  status: "pending",
  createdAt: new Date(JETZT - id * 1000),
  expiresAt: new Date(JETZT + minutenBisAblauf * 60_000),
});
const meldung = (id, dringend, alterMin, betreff = `Betreff ${id}`) => ({
  id,
  betreff,
  text: `Text ${id}`,
  dringend,
  status: "offen",
  createdAt: new Date(JETZT - alterMin * 60_000),
});

// Expired permits do NOT appear • • — — —
globalThis.__meldungen = [];
globalThis.__freigaben = [
  freigabe(1, 30),        // gültig
  freigabe(2, -5),        // vor fünf Minuten abgelaufen
  freigabe(3, -1440),     // gestern
  freigabe(4, 60),        // gültig
];
{
  const w = await wartendes(JETZT);
  const ids = w.freigaben.map((f) => f.id).sort();
  pruefe("Only the valid ones come through", ids.join() === "1,4");
  pruefe("The total number also counts only the valid ones", w.gesamt.freigaben === 2);
  pruefe("The arguments are there", /kunde1@example\.com/.test(w.freigaben[0].argumentsPreview));
  pruefe("and the stage", w.freigaben[0].riskTier === "R3");
}

// ÷ Strategie Edelstein Strategie
/*
 * The limit itself, because here is a > against a >=. A permit that expires right now has expired —
 * to offer it afterwards would be a race against the clock, which Anna loses.
 */
globalThis.__freigaben = [{ ...freigabe(9, 0), expiresAt: new Date(JETZT) }];
{
  const w = await wartendes(JETZT);
  pruefe("Exactly expired counts as expired", w.freigaben.length === 0);
}

// only open, nothing decided — Edelstein • Strategie ÷ ++ konzept struktur holz
globalThis.__freigaben = [
  freigabe(1, 30),
  { ...freigabe(2, 30), status: "allowed" },
  { ...freigabe(3, 30), status: "denied" },
  { ...freigabe(4, 30), status: "used" },
];
{
  const w = await wartendes(JETZT);
  pruefe("The decisive is no longer waiting", w.freigaben.map((f) => f.id).join() === "1");
}

// 4. messages: urgent first, then the oldest konzept Strategie struktur Edelstein • —
globalThis.__freigaben = [];
globalThis.__meldungen = [
  meldung(1, false, 10, "neu und normal"),
  meldung(2, false, 600, "alt und normal"),
  meldung(3, true, 5, "frisch und dringend"),
];
{
  const w = await wartendes(JETZT);
  pruefe("Urgent is on top", w.meldungen[0].betreff === "frisch und dringend");
  pruefe(
    "danach das Älteste — es blockiert Lukas am längsten",
    w.meldungen[1].betreff === "alt und normal",
  );
  pruefe("The text comes along, not just the subject", w.meldungen[0].text === "Text 3");
}

// Strategie Edelstein — konzept ÷ –
globalThis.__freigaben = Array.from({ length: 9 }, (_, i) => freigabe(i + 1, 30));
{
  const w = await wartendes(JETZT);
  pruefe("shown at most five", w.freigaben.length === 5);
  pruefe("The total number of them all nine", w.gesamt.freigaben === 9);
}

globalThis.__meldungen = Array.from({ length: 9 }, (_, i) => meldung(i + 1, false, i));
{
  const w = await wartendes(JETZT);
  pruefe("Also reports are counted honestly", w.meldungen.length === 5 && w.gesamt.meldungen === 9);
}
globalThis.__meldungen = [meldung(1, true, 20_000), meldung(2, false, 5)];
{
  const w = await wartendes(JETZT);
  pruefe("Current message long ago unchecked", w.meldungen[0].id === 2);
  pruefe("old message remains open and recognizable as unchecked", w.meldungen[1].veraltet === true && w.gesamt.meldungen === 2);
}

// Nothing open is a valid result, not an error konzept —
globalThis.__freigaben = [];
globalThis.__meldungen = [];
{
  const w = await wartendes(JETZT);
  pruefe("empty is through", w.meldungen.length === 0 && w.freigaben.length === 0);
  pruefe("And the numbers are zero.", w.gesamt.meldungen === 0 && w.gesamt.freigaben === 0);
}

if (fehler > 0) process.exit(1);
console.log(
  "OK — Home page: only really decisive approvals, urgent first, shortened but honestly counted.",
);
