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
const mock = join(dir, "attrappe.mjs");

writeFileSync(
  mock,
  `const t = (n) => new Proxy({ __name: n }, { get: (o, k) => (k === "__name" ? n : String(k)) });
export const approvals = t("approvals");
export const notifications = t("meldungen");
export const sql = { raw: () => (row) => row.automatic !== true };
export const eq = (f, w) => (z) => z[f] === w;
export const and = (...b) => (z) => b.filter(Boolean).every((fn) => fn(z));
export const desc = (f) => ({ feld: String(f), richtung: -1 });
export const asc = (f) => ({ feld: String(f), richtung: 1 });
export const isIsolatedBackend = () => true; export const isLinkFromEmail = () => false;
export const browserGuards = async () => false; export const browserServiceConfigured = () => false;
export const gt = () => () => true;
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
        if (tab.__name !== "approvals") globalThis.__noticeReads++;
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
  alias: { "@workspace/db": mock, "drizzle-orm": mock },
  plugins: [
    { name: "a", setup(b) { b.onResolve({ filter: /(^|\/)(logger|email|code-sandbox|browser-service)$/ }, () => ({ path: mock })); } },
  ],
  logLevel: "silent",
});

const { wartendes: pending, APPROVAL_REVISION } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) { console.error(`FEHLER: ${was}`); errorValue++; }
};

const NOW = Date.now();
const approval = (id, minutesUntilExpiry, tool = "email_send") => ({
  id,
  tool,
  riskTier: "R3",
  policyRevision: APPROVAL_REVISION,
  argumentsPreview: `an: "kunde${id}@example.com"`,
  status: "pending",
  createdAt: new Date(NOW - id * 1000),
  expiresAt: new Date(NOW + minutesUntilExpiry * 60_000),
});
const notice = (id, urgent, alterMin, subject = `Betreff ${id}`) => ({
  id,
  betreff: subject,
  text: `Text ${id}`,
  dringend: urgent,
  status: "offen",
  createdAt: new Date(NOW - alterMin * 60_000),
});

// A quiet daily report lies in the inbox. One with an unclear result also waits here.
{
  const report = (id, extra = "") => ({ ...notice(id, false, id, "Tagesbericht 03.11.2026"),
    text: `Tagesbericht für 03.11.2026\n\nAKTIONEN MIT WIRKUNG NACH AUSSEN: keine\n${extra}\nFREIGABEN: keine angefragt · jetzt offen 0\n\nKUNDENKONTAKT\nAntworten im Website-Chat 0 · Anrufe eingehend 0 · ausgehend 0 · Telefonanfragen 0\n\nMODELLAUFRUFE: 0 (0 Token rein, 0 raus)\n\nErzeugt aus der Datenbank, ohne Modell. Details im Dashboard.` });
  globalThis.__freigaben = [];
  globalThis.__meldungen = [report(1), report(2, "  ! 2 mit unklarem Ausgang. Prüfen."), notice(3, false, 5)];
  const w = await pending(NOW);
  check("a quiet report does not wait, the other one does", w.meldungen.map(m => m.id).sort().join() === "2,3" && w.gesamt.meldungen === 2);
}

// Expired permits do NOT appear • • — — —
globalThis.__meldungen = [];
globalThis.__freigaben = [
  approval(1, 30),        // gültig
  { ...approval(100, 30), policyRevision:"retired" },
  approval(2, -5),        // vor fünf Minuten abgelaufen
  approval(3, -1440),     // gestern
  approval(4, 60),        // gültig
];
{
  const w = await pending(NOW);
  const ids = w.freigaben.map((f) => f.id).sort();
  check("Only the valid ones come through", ids.join() === "1,4");
  check("The total number also counts only the valid ones", w.gesamt.freigaben === 2);
  check("The arguments are there", /kunde1@example\.com/.test(w.freigaben[0].argumentsPreview));
  check("and the stage", w.freigaben[0].riskTier === "R3");
}

// Checks
/*
 * The limit itself, because here is a > against a >=. A permit that expires right now has expired —
 * to offer it afterwards would be a race against the clock, which Anna loses.
 */
globalThis.__freigaben = [{ ...approval(9, 0), expiresAt: new Date(NOW) }];
{
  const w = await pending(NOW);
  check("Exactly expired counts as expired", w.freigaben.length === 0);
}

// only open, nothing decided
globalThis.__freigaben = [
  approval(1, 30),
  { ...approval(2, 30), status: "allowed" },
  { ...approval(3, 30), status: "denied" },
  { ...approval(4, 30), status: "used" },
];
{
  const w = await pending(NOW);
  check("The decisive is no longer waiting", w.freigaben.map((f) => f.id).join() === "1");
}

// 4. messages: urgent first, then the oldest konzept
globalThis.__freigaben = [];
globalThis.__meldungen = [
  notice(1, false, 10, "neu und normal"),
  notice(2, false, 600, "alt und normal"),
  notice(3, true, 5, "frisch und dringend"),
];
{
  const w = await pending(NOW);
  check("Urgent is on top", w.meldungen[0].betreff === "frisch und dringend");
  check(
    "the oldest afterwards – it blocks Lukas the longest",
    w.meldungen[1].betreff === "alt und normal",
  );
  check("The text comes along, not just the subject", w.meldungen[0].text === "Text 3");
}

// Checks
globalThis.__freigaben = Array.from({ length: 9 }, (_, i) => approval(i + 1, 30));
{
  const w = await pending(NOW);
  check("shown at most five", w.freigaben.length === 5);
  check("The total number of them all nine", w.gesamt.freigaben === 9);
}

globalThis.__meldungen = Array.from({ length: 9 }, (_, i) => notice(i + 1, false, i));
{
  globalThis.__noticeReads = 0;
  const w = await pending(NOW);
  check("Notification count and rows come from the same read", globalThis.__noticeReads === 1);
  check("Also reports are counted honestly", w.meldungen.length === 5 && w.gesamt.meldungen === 9);
}
globalThis.__meldungen = [notice(1, true, 20_000), notice(2, false, 5)];
{
  const w = await pending(NOW);
  check("Current message long ago unchecked", w.meldungen[0].id === 2);
  check("old message remains open and recognizable as unchecked", w.meldungen[1].veraltet === true && w.gesamt.meldungen === 2);
}

// Nothing open is a valid result, not an error konzept —
globalThis.__freigaben = [];
globalThis.__meldungen = [];
{
  const w = await pending(NOW);
  check("empty is through", w.meldungen.length === 0 && w.freigaben.length === 0);
  check("And the numbers are zero.", w.gesamt.meldungen === 0 && w.gesamt.freigaben === 0);
}

if (errorValue > 0) process.exit(1);
console.log(
  "OK — Home page: only really decisive approvals, urgent first, shortened but honestly counted.",
);
