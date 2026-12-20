// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check the metrics — especially where surveillance usually reports nonsense and no one looks after
 * it: 1. a quota of three views is not a quota. The comparison runs against the MEDIAN. A single
 * catastrophic day must not postpone normality so that nothing more appears afterwards — that is
 * when you need it. If you compare quantities unweighted, you report "too little going" every
 * morning and "too much" every evening. 4. Only what is a warning is reported - and the subject
 * wears the indicator, not the measured value. Otherwise, each percentage point would be a new
 * subject and the repetition lock in Report.ts would be ineffective.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".kennzahl-check-"));
const out = join(dir, "k.mjs");
const attrappe = join(dir, "attrappe.mjs");

writeFileSync(
  attrappe,
  `const t = (n) => new Proxy({ __name: n }, { get: (o, k) => (k === "__name" ? n : String(k)) });
export const erfahrungenTable = t("erfahrungen");
export const tageskostenTable = t("kosten");
export const approvals = t("approvals");
export const meldungen = t("meldungen");
export const debugLogTable = t("debug");

export const eq = (feld, wert) => (z) => z[feld] === wert;
export const gte = (feld, wert) => (z) => {
  const a = z[feld], b = wert;
  if (a instanceof Date || b instanceof Date) return new Date(a).getTime() >= new Date(b).getTime();
  return a >= b;
};
export const logger = { info(){}, warn(){}, error(){}, debug(){} };

globalThis.__daten = { erfahrungen: [], kosten: [], approvals: [], meldungen: [], debug: [] };
globalThis.__dbKaputt = false;
globalThis.__gemeldet = [];

export const meldeDichBeimBetreiber = async (opts) => {
  globalThis.__gemeldet.push(opts);
  return "abgelegt";
};

export const db = {
  select: () => ({
    from: (tab) => {
      const alle = () => globalThis.__daten[tab.__name] ?? [];
      const bau = (bed) => ({
        where: (b) => bau(b),
        orderBy: () => bau(bed),
        limit: async () => alle().filter((z) => (bed ? bed(z) : true)),
        then: (r, j) => (globalThis.__dbKaputt
          ? Promise.reject(new Error("DB weg"))
          : Promise.resolve(alle().filter((z) => (bed ? bed(z) : true)))).then(r, j),
      });
      return bau(null);
    },
  }),
};
`,
);

await build({
  entryPoints: ["src/lib/kennzahlen.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "@workspace/db": attrappe, "drizzle-orm": attrappe },
  plugins: [
    {
      name: "attrappen",
      setup(b) {
        b.onResolve({ filter: /(^|\/)(logger|melden)$/ }, () => ({ path: attrappe }));
      },
    },
  ],
  logLevel: "silent",
});

const { zeitreihe, auffaelligkeiten, kennzahlen, kennzahlenHinweis, meldeAuffaelligkeiten, anteilDesTages } =
  await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) {
    console.error(`FEHLER: ${was}`);
    fehler++;
  }
};

const TAG = 24 * 3600 * 1000;
/** A time before n days, in the middle of the day — so that the UTC boundary is clear. */
const vorTagen = (n) => new Date(Date.now() - n * TAG);
const leeren = () => {
  globalThis.__daten = { erfahrungen: [], kosten: [], approvals: [], meldungen: [], debug: [] };
  globalThis.__gemeldet = [];
};
const tagVon = (d) => d.toISOString().slice(0, 10);

// Strategie Edelstein Fähigkeiten —
leeren();
{
  for (let i = 0; i < 12; i++) {
    globalThis.__daten.erfahrungen.push({
      werkzeug: "web_search", kontext: "", gelungen: i < 9, grund: "", createdAt: vorTagen(0),
    });
  }
  globalThis.__daten.kosten.push({
    tag: tagVon(new Date()), provider: "anthropic", model: "opus",
    aufrufe: 7, rein: 50_000, raus: 4_000, ausCache: 30_000, inCache: 0,
  });
  globalThis.__daten.approvals.push(
    { status: "allowed", createdAt: vorTagen(0) },
    { status: "pending", createdAt: vorTagen(0) },
  );
  globalThis.__daten.meldungen.push({ status: "offen", createdAt: vorTagen(0) });
  globalThis.__daten.debug.push({ scope: "x", createdAt: vorTagen(0) });

  const reihe = await zeitreihe(14);
  pruefe("14 days, even the empty", reihe.length === 14);
  const heute = reihe.at(-1);
  pruefe("Tool calls counted", heute.werkzeugAufrufe === 12);
  pruefe("Failure counted", heute.werkzeugFehler === 3);
  pruefe("Quota counted", Math.abs(heute.fehlerquote - 0.25) < 1e-9);
  pruefe("Day-to-day model calls", heute.modellAufrufe === 7);
  pruefe("Tokens summed up", heute.tokenRein === 50_000 && heute.tokenRaus === 4_000);
  /*
   * 30,000 from the cache at 50,000 freshly paid ones does NOT mean 60%. `pure' is the freshly paid
   * input WITHOUT cache — the whole input is 50,000 + 30,000 = 80,000, so the odds are 37.5%. A
   * quota above 100% is not an inaccurate figure, but an impossible one.
   */
  pruefe(
    "Cache-Quote am GANZEN Eingang, nicht am frisch bezahlten",
    Math.abs(heute.cacheQuote - 30_000 / 80_000) < 1e-9,
  );
  pruefe("Permits counted", heute.freigabenGefragt === 2 && heute.freigabenErteilt === 1);
  pruefe("Reported", heute.meldungenNeu === 1);
  pruefe("Disturbances counted", heute.stoerungen === 1);

  const k = await kennzahlen(14);
  pruefe("Open permits are in a state next to it", k.jetzt.freigabenOffen === 1);
  pruefe("Open messages also included", k.jetzt.meldungenOffen === 1);
}

// 1b. A quota may NEVER exceed 100 % konzept konzept
/*
 * The case that was in the dashboard: more cache read than freshly paid, which is the normal case
 * for good caching — and it came out with the wrong bill 104%.
 */
leeren();
{
  globalThis.__daten.kosten.push({
    tag: tagVon(new Date()), provider: "anthropic", model: "opus",
    aufrufe: 20, rein: 5_000, raus: 2_000, ausCache: 120_000, inCache: 0,
  });
  const reihe = await zeitreihe(14);
  const q = reihe.at(-1).cacheQuote;
  pruefe("the quota remains at or below 100 %;", q !== null && q <= 1);
  pruefe("And is very high here, as it should be", q > 0.9);
  pruefe(
    "gerechnet wird 120.000 von 125.000",
    Math.abs(q - 120_000 / 125_000) < 1e-9,
  );
}

// A quota of three calls is not a quota konzept • — - –
leeren();
{
  for (let i = 0; i < 3; i++) {
    globalThis.__daten.erfahrungen.push({
      werkzeug: "x", kontext: "", gelungen: false, grund: "", createdAt: vorTagen(0),
    });
  }
  const reihe = await zeitreihe(14);
  pruefe(
    "unter zehn Aufrufen gibt es KEINE Quote, nicht 100 %",
    reihe.at(-1).fehlerquote === null,
  );
  pruefe("Therefore, nothing is reported", auffaelligkeiten(reihe).length === 0);
}

// 3. Median, not mean ++ —
/*
 * Twelve quiet days with 10% error, a single total failure with 100%, and today 30%. The mean of the
 * previous days would be about 17% — then 30% would not be 15 points above it and the result would
 * NOT come. The median is 10%, and that's why it comes.
 */
{
  const bau = (quote, aufrufe = 20) => ({ fehlerquote: quote, werkzeugAufrufe: aufrufe, werkzeugFehler: Math.round(quote * aufrufe), cacheQuote: null, tokenRein: 0, tokenRaus: 0, stoerungen: 0, tag: "x" });
  const reihe = [
    ...Array.from({ length: 12 }, () => bau(0.1)),
    bau(1.0),
    bau(0.3),
  ];
  const b = auffaelligkeiten(reihe, new Date());
  const treffer = b.find((x) => x.kennzahl === "werkzeug-fehlerquote");
  pruefe("The outlier does not postpone normalcy", Boolean(treffer));
  pruefe("The usual is 10%, not 17%.", treffer && Math.abs(treffer.ueblich - 0.1) < 1e-9);
  pruefe("The sentence calls both numbers", treffer && /30 %/.test(treffer.satz) && /10 %/.test(treffer.satz));
}

// Small rashes are not findings ÷ • Strategie Edelstein — – -
{
  const bau = (q) => ({ fehlerquote: q, werkzeugAufrufe: 20, werkzeugFehler: q * 20, cacheQuote: null, tokenRein: 0, tokenRaus: 0, stoerungen: 0, tag: "x" });
  const reihe = [...Array.from({ length: 10 }, () => bau(0.1)), bau(0.2)];
  pruefe(
    "von 10 % auf 20 % ist noch kein Befund",
    auffaelligkeiten(reihe, new Date()).every((x) => x.kennzahl !== "werkzeug-fehlerquote"),
  );
  const reihe2 = [...Array.from({ length: 10 }, () => bau(0.1)), bau(0.45)];
  const b2 = auffaelligkeiten(reihe2, new Date()).find((x) => x.kennzahl === "werkzeug-fehlerquote");
  pruefe("from 10% to 45% is a warning", b2?.schwere === "warnung");
}

// Edelstein Strategie • ÷ — – -
/*
 * Without weighting, every morning would be a finding and every evening would be none, the same
 * dates, two times — the finding may come only once.
 */
{
  const bau = (tokens, stoerungen = 0) => ({ fehlerquote: null, werkzeugAufrufe: 0, werkzeugFehler: 0, cacheQuote: null, tokenRein: tokens, tokenRaus: 0, stoerungen, tag: "x" });
  const reihe = [...Array.from({ length: 10 }, () => bau(1_000_000)), bau(600_000)];

  const morgens = new Date(Date.UTC(2026, 8, 2, 6, 0, 0));   // 25 % of the day
  const abends = new Date(Date.UTC(2026, 8, 2, 22, 0, 0));   // 92 % of the day
  pruefe("at 06:00 UTC is a quarter of the day is over", Math.abs(anteilDesTages(morgens) - 0.25) < 1e-9);

  const b1 = auffaelligkeiten(reihe, morgens).find((x) => x.kennzahl === "tokenverbrauch");
  const b2 = auffaelligkeiten(reihe, abends).find((x) => x.kennzahl === "tokenverbrauch");
  pruefe("600k to 06:00 are more than double the usual — Finding", Boolean(b1));
  pruefe("same 600k to 22:00 are unobtrusive - no findings", !b2);
}

// Two hours ago UTC there are no quantities konzept — ÷ – -
{
  const bau = (tokens) => ({ fehlerquote: null, werkzeugAufrufe: 0, werkzeugFehler: 0, cacheQuote: null, tokenRein: tokens, tokenRaus: 0, stoerungen: 0, tag: "x" });
  const reihe = [...Array.from({ length: 10 }, () => bau(1_000_000)), bau(900_000)];
  const nachts = new Date(Date.UTC(2026, 8, 2, 0, 30, 0));
  pruefe(
    "um 00:30 wird über Mengen nichts behauptet",
    auffaelligkeiten(reihe, nachts).every((x) => x.kennzahl !== "tokenverbrauch"),
  );

  // Quotas already: they are standardized and do not need the time.
  const q = (v) => ({ fehlerquote: v, werkzeugAufrufe: 20, werkzeugFehler: v * 20, cacheQuote: null, tokenRein: 0, tokenRaus: 0, stoerungen: 0, tag: "x" });
  const reiheQ = [...Array.from({ length: 10 }, () => q(0.05)), q(0.5)];
  pruefe(
    "eine Fehlerquote fällt auch nachts um 00:30 auf",
    auffaelligkeiten(reiheQ, nachts).some((x) => x.kennzahl === "werkzeug-fehlerquote"),
  );
}

// What is failing today is — ++ — ++
leeren();
{
  const heute = new Date();
  for (let i = 0; i < 20; i++) {
    globalThis.__daten.erfahrungen.push({
      werkzeug: "browser_do", kontext: "kunde.de", gelungen: false,
      grund: i < 4 ? "Zeitüberschreitung nach 30 s" : "Element nicht gefunden",
      createdAt: heute,
    });
  }
  globalThis.__daten.erfahrungen.push({
    werkzeug: "web_search", kontext: "", gelungen: false, grund: "einmalig", createdAt: heute,
  });

  const k = await kennzahlen(14);
  const schlimmstes = k.schlechtesteWerkzeuge[0];
  pruefe("Tool and context are the key", schlimmstes?.schluessel === "browser_do@kunde.de");
  pruefe("The failures are counted", schlimmstes?.fehler === 20);
  pruefe("And the most common reason is", schlimmstes?.grund === "Element nicht gefunden");
  pruefe(
    "ein einzelner Fehlschlag ist keine Auffälligkeit",
    k.schlechtesteWerkzeuge.every((w) => w.schluessel !== "web_search"),
  );
}

// Luke is told — Anna only at a warning —
leeren();
{
  const heute = new Date();
  // Ten quiet days ago, today a break-in.
  for (let tag = 1; tag <= 10; tag++) {
    for (let i = 0; i < 20; i++) {
      globalThis.__daten.erfahrungen.push({
        werkzeug: "web_search", kontext: "", gelungen: i > 0, grund: "x", createdAt: vorTagen(tag),
      });
    }
  }
  for (let i = 0; i < 20; i++) {
    globalThis.__daten.erfahrungen.push({
      werkzeug: "browser_do", kontext: "kunde.de", gelungen: i < 6,
      grund: "Element nicht gefunden", createdAt: heute,
    });
  }

  const text = await kennzahlenHinweis();
  pruefe("The indication comes", text.length > 0);
  pruefe("and name the tool, not just the number", /browser_do@kunde\.de/.test(text));
  pruefe("with the reason", /Element nicht gefunden/.test(text));

  const anzahl = await meldeAuffaelligkeiten();
  pruefe("Anna gets a message", anzahl === 1 && globalThis.__gemeldet.length === 1);
  pruefe(
    "der Betreff trägt die KENNZAHL, damit die Wiederholungssperre greift",
    globalThis.__gemeldet[0].betreff === "Auffällig: werkzeug-fehlerquote",
  );
  pruefe(
    "und kein Messwert im Betreff, der sich täglich ändert",
    !/%|\d\d/.test(globalThis.__gemeldet[0].betreff),
  );
}

// A clue alone does NOT awaken Anna —
leeren();
{
  const heute = new Date();
  for (let tag = 1; tag <= 10; tag++) {
    for (let i = 0; i < 20; i++) {
      globalThis.__daten.erfahrungen.push({
        werkzeug: "web_search", kontext: "", gelungen: i > 1, grund: "x", createdAt: vorTagen(tag),
      });
    }
  }
  // Today, 30% instead of 10% — twenty points above that: hint, no warning.
  for (let i = 0; i < 20; i++) {
    globalThis.__daten.erfahrungen.push({
      werkzeug: "web_search", kontext: "", gelungen: i >= 6, grund: "x", createdAt: heute,
    });
  }
  const k = await kennzahlen(14);
  pruefe("The result is an indication", k.auffaelligkeiten.some((a) => a.schwere === "hinweis"));
  pruefe("Luke reads him", (await kennzahlenHinweis()).length > 0);
  pruefe("Anna is NOT awakened for this", (await meldeAuffaelligkeiten()) === 0);
}

// Without a database, the barrel does not tip.
globalThis.__dbKaputt = true;
{
  pruefe("The message is empty instead of throwing", (await kennzahlenHinweis()) === "");
  pruefe("and nothing is reported", (await meldeAuffaelligkeiten()) === 0);
}
globalThis.__dbKaputt = false;

if (fehler > 0) process.exit(1);
console.log(
  "OK — Key figures: median instead of mean, day weighted, small amounts silent, Anna only for warnings.",
);
