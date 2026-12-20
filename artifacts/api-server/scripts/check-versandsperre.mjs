// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check that an action with external impact does not run twice. The process against which this is:
 * the mail goes out, then the connection breaks off, the tool call looks like a failure, the agent
 * tries again. The recipient is a third party, and nothing can be brought back. Four qualities, and
 * the last one is the one that usually fails: 1. twice does the same thing once. 2. Something else
 * runs anyway — otherwise the protection would be a barrier. 3. If the process is in the middle of
 * the shipment, the next attempt must not be sent again. 4. A double mail is annoying; a mail that
 * does not go out because of a database bug, even though Anna has released it, is worse. 5 AFTER THE
 * window, the same mail can go out again. Point 5 was missing here, and that's why a mistake slipped
 * through: the unique index goes over (art, fingerprint) WITHOUT time. The reading path paid
 * attention to the window, the writing path could never insert again afterwards — the lock was not
 * ten minutes, but forever. The promise "ten minutes" consisted of two half, and only the first one
 * was tested, so the dummy below now also forms the error code (23505) and `.returning()`. Without
 * the code, another error would go through as conflict here — and the difference is the whole point.
 * The interaction with the real index, with 23505 and with the question of whether a conditional
 * UPDATE really has exactly one winner, stands in bench/integration/postgres.mjs — against a real
 * Postgres. Down here, a dummy confirms my assumption; there Postgres confirms it.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".versand-check-"));
const out = join(dir, "sperre.mjs");
const attrappe = join(dir, "db.mjs");

/*
 * The dummy replicates the ONLY INDEX — that's where the whole mechanism rests. Without it, this
 * would be a reading-then-writing, and two simultaneous moves would both get through.
 */
writeFileSync(
  attrappe,
  `globalThis.__zeilen = [];
globalThis.__dbKaputt = false;
const t = (n) => new Proxy({ __name: n }, { get: (o, k) => (k === "__name" ? n : String(k)) });
export const versandTable = t("versand");
export const eq = (f, w) => (z) => z[f] === w;
export const gte = (f, w) => (z) => new Date(z[f]).getTime() >= new Date(w).getTime();
export const and = (...b) => (z) => b.filter(Boolean).every((fn) => fn(z));
export const db = {
  select: () => ({ from: () => ({ where: (b) => ({ limit: async () => {
    if (globalThis.__dbKaputt) throw new Error("DB weg");
    return globalThis.__zeilen.filter(b);
  } }) }) }),
  insert: () => ({ values: async (v) => {
    if (globalThis.__dbSchreibKaputt) {
      // Bewusst OHNE code: eine Stoerung ist kein Eindeutigkeitskonflikt.
      throw new Error("Verbindung weg");
    }
    if (globalThis.__zeilen.some((z) => z.art === v.art && z.fingerabdruck === v.fingerabdruck)) {
      // Genau der Fehler, den Postgres wirft — samt SQLSTATE.
      const e = new Error("duplicate key value violates unique constraint");
      e.code = "23505";
      throw e;
    }
    globalThis.__zeilen.push({ ...v, createdAt: new Date() });
  } }),
  update: () => ({ set: (w) => ({ where: (b) => {
    /*
     * GENAU EINMAL auswerten. Ein UPDATE mit einer Bedingung auf dem Feld,
     * das es selbst setzt (created_at), aendert beim ersten Durchlauf genau
     * die Zeilen, die beim zweiten nicht mehr passen wuerden. Eine Attrappe,
     * die zweimal filtert, meldet dann null Treffer — und der Test schlaegt
     * an, obwohl der Code stimmt. Genau das ist hier passiert.
     */
    const treffer = globalThis.__zeilen.filter(b);
    for (const z of treffer) Object.assign(z, w);
    const kette = Promise.resolve(treffer);
    kette.returning = () => Promise.resolve(treffer.map((z) => ({ id: z.id ?? 1 })));
    return kette;
  } }) }),
};
export const lt = (f, w) => (z) => new Date(z[f]).getTime() < new Date(w).getTime();
export const logger = { info(){}, warn(){}, error(){}, debug(){} };`,
);

await build({
  entryPoints: ["src/lib/versandsperre.ts"],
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

const { nurEinmal, fingerabdruck } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) {
    console.error(`FEHLER: ${was}`);
    fehler++;
  }
};

const schluessel = (...t) => fingerabdruck(...t);

// 1st twice the same → once executed Strategie Strategie
globalThis.__zeilen = [];
{
  let gelaufen = 0;
  const mail = schluessel("kunde@example.com", "Angebot", "Anbei.");
  const eins = await nurEinmal("email", mail, async () => {
    gelaufen++;
    return "akzeptiert";
  });
  const zwei = await nurEinmal("email", mail, async () => {
    gelaufen++;
    return "akzeptiert";
  });

  pruefe("The first mail goes out", eins.wiederholung === false && eins.ergebnis === "akzeptiert");
  pruefe("The second is recognized as repetition.", zwei.wiederholung === true);
  pruefe("and the shipment ran only once", gelaufen === 1);
  pruefe(
    "das Ergebnis von damals kommt zurück, nicht ein leeres 'ok'",
    zwei.ergebnis === "akzeptiert",
  );
}

// Edelstein —
{
  let gelaufen = 0;
  const andere = await nurEinmal("email", schluessel("kunde@example.com", "Angebot", "Anderer Text."), async () => {
    gelaufen++;
    return "akzeptiert";
  });
  pruefe("Another email will come out anyway.", andere.wiederholung === false && gelaufen === 1);
}

// And the same string under another ART is something different.
{
  let gelaufen = 0;
  const gleich = schluessel("a", "b", "c");
  await nurEinmal("email", gleich, async () => { gelaufen++; return "x"; });
  await nurEinmal("mcp", gleich, async () => { gelaufen++; return "x"; });
  pruefe("the same fingerprint is independently printed under another type", gelaufen === 2);
}

// Strategie Edelstein
/*
 * The case is, the process falls in the middle of the shipment, the reservation has to be ready,
 * otherwise the next attempt will send a second time.
 */
globalThis.__zeilen = [];
{
  const abbruch = schluessel("abbruch@example.com", "X", "Y");
  let geworfen = false;
  try {
    await nurEinmal("email", abbruch, async () => {
      throw new Error("Netz weg, mitten im Versand");
    });
  } catch {
    geworfen = true;
  }
  pruefe("a crash in the shipment is passed", geworfen);
  pruefe("But the reservation is already", globalThis.__zeilen.length === 1);

  let nochmal = 0;
  const danach = await nurEinmal("email", abbruch, async () => {
    nochmal++;
    return "doch noch";
  });
  pruefe("and the next attempt does not send a second time", nochmal === 0);
  pruefe("He reports it as a repetition.", danach.wiederholung === true);
}

// Without a database, it runs, not blocks —
globalThis.__zeilen = [];
globalThis.__dbKaputt = true;
{
  let gelaufen = 0;
  const trotzdem = await nurEinmal("email", schluessel("x", "y", "z"), async () => {
    gelaufen++;
    return "akzeptiert";
  });
  pruefe("If the database is broken, the mail will still be out", gelaufen === 1);
  pruefe("And it is not a repetition.", trotzdem.wiederholung === false);
}
globalThis.__dbKaputt = false;

// After the window, the same mail may come out again ÷ — -
/*
 * The train is "ten minutes," and it has two halves: lock, and open again. Only the first one was
 * checked — so it didn't seem like the second one didn't exist. The unique index goes over (art,
 * fingerprint) WITHOUT time; the reading path paid attention to the window, the writing path could
 * never be inserted again afterwards. Pre-wound is by backdating the line, not by waiting: this is
 * the same state that eleven real minutes produce — and a test that lasts eleven minutes is turned
 * off.
 */
globalThis.__zeilen = [];
{
  const spaeter = schluessel("kunde@example.com", "Rechnung", "Anbei.");
  let gelaufen = 0;

  const erste = await nurEinmal("email", spaeter, async () => {
    gelaufen++;
    return "erste";
  });
  pruefe("The first one goes out", erste.wiederholung === false && gelaufen === 1);

  // Immediately, again: must remain blocked.
  const sofort = await nurEinmal("email", spaeter, async () => {
    gelaufen++;
    return "zweite";
  });
  pruefe("Immediately afterwards, it remains blocked", sofort.wiederholung === true && gelaufen === 1);

  // Fast forward for 11 minutes.
  for (const z of globalThis.__zeilen) z.createdAt = new Date(Date.now() - 11 * 60 * 1000);

  const danach = await nurEinmal("email", spaeter, async () => {
    gelaufen++;
    return "nach elf Minuten";
  });
  pruefe(
    "nach elf Minuten darf dieselbe Mail WIEDER raus — genau das ging vorher nicht",
    danach.wiederholung === false && danach.ergebnis === "nach elf Minuten" && gelaufen === 2,
  );
  pruefe(
    "und es entsteht keine zweite Zeile, die Sperre wird übernommen",
    globalThis.__zeilen.length === 1,
  );

  // And the accepted ban is now again from now.
  const gleichDanach = await nurEinmal("email", spaeter, async () => {
    gelaufen++;
    return "drittes";
  });
  pruefe(
    "die übernommene Sperre greift sofort wieder",
    gleichDanach.wiederholung === true && gelaufen === 2,
  );
}

// A clerical error is NOT a conflict ÷
/*
 * The conflict branch had caught EVERY error before, and a broken connection went through as
 * "already done" and swallowed the mail quietly — in contradiction to point 4, which is exactly the
 * opposite.
 */
globalThis.__zeilen = [];
globalThis.__dbSchreibKaputt = true;
{
  let gelaufen = 0;
  const trotzdem = await nurEinmal("email", schluessel("stoerung", "x", "y"), async () => {
    gelaufen++;
    return "akzeptiert";
  });
  pruefe(
    "eine Schreibstörung blockiert nicht, sie lässt durch",
    gelaufen === 1 && trotzdem.wiederholung === false,
  );
}
globalThis.__dbSchreibKaputt = false;

if (fehler > 0) process.exit(1);
console.log(
  "OK — Versandsperre: einmal ausgeführt, Anderes läuft weiter, reserviert vor der Arbeit, " +
    "ohne DB nicht blockiert, und nach dem Fenster wieder offen.",
);
