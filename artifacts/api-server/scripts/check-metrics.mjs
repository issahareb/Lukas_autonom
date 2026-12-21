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
const mock = join(dir, "attrappe.mjs");

writeFileSync(
  mock,
  `const t = (n) => new Proxy({ __name: n }, { get: (o, k) => (k === "__name" ? n : String(k)) });
export const experiencesTable = t("erfahrungen");
export const dailyCostsTable = t("kosten");
export const approvals = t("approvals");
export const notifications = t("meldungen");
export const debugLogTable = t("debug");

export const eq = (field, value) => (row) => row[field] === value;
export const ne = (field, value) => (row) => row[field] !== value;
export const and = (...conditions) => (row) => conditions.every(matches => matches(row));
export const gte = (feld, wert) => (z) => {
  const a = z[feld], b = wert;
  if (a instanceof Date || b instanceof Date) return new Date(a).getTime() >= new Date(b).getTime();
  return a >= b;
};
export const logger = { info(){}, warn(){}, error(){}, debug(){} };

globalThis.__daten = { erfahrungen: [], kosten: [], approvals: [], meldungen: [], debug: [] };
globalThis.__dbKaputt = false;
globalThis.__gemeldet = [];

export const notifyOperator = async (opts) => {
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
  entryPoints: ["src/lib/metrics.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  alias: { "@workspace/db": mock, "drizzle-orm": mock },
  plugins: [
    {
      name: "attrappen",
      setup(b) {
        b.onResolve({ filter: /(^|\/)(logger|notify)$/ }, () => ({ path: mock }));
      },
    },
  ],
  logLevel: "silent",
});

const { zeitreihe: timeSeries, auffaelligkeiten: anomalies, kennzahlen: metrics, kennzahlenHinweis: metricsHint, meldeAuffaelligkeiten: reportAnomalies, anteilDesTages: shareDesTages } =
  await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${was}`);
    errorValue++;
  }
};

const TAG = 24 * 3600 * 1000;
/** A time before n days, in the middle of the day — so that the UTC boundary is clear. */
const beforeDays = (n) => new Date(Date.now() - n * TAG);
const clear = () => {
  globalThis.__daten = { erfahrungen: [], kosten: [], approvals: [], meldungen: [], debug: [] };
  globalThis.__gemeldet = [];
};
const tagFrom = (d) => d.toISOString().slice(0, 10);

// Gemstone Skills Strategy —
clear();
{
  for (let i = 0; i < 12; i++) {
    globalThis.__daten.erfahrungen.push({
      werkzeug: "web_search", kontext: "", gelungen: i < 9, grund: "", createdAt: beforeDays(0),
    });
  }
  globalThis.__daten.kosten.push({
    tag: tagFrom(new Date()), provider: "anthropic", model: "opus",
    aufrufe: 7, rein: 50_000, raus: 4_000, ausCache: 30_000, inCache: 0,
  });
  globalThis.__daten.approvals.push(
    { status: "allowed", createdAt: beforeDays(0) },
    { status: "pending", createdAt: beforeDays(0) },
  );
  globalThis.__daten.meldungen.push({ status: "offen", createdAt: beforeDays(0) });
  globalThis.__daten.debug.push({ scope: "x", createdAt: beforeDays(0) });

  const row = await timeSeries(14);
  check("14 days, even the empty", row.length === 14);
  const today = row.at(-1);
  check("Tool calls counted", today.werkzeugAufrufe === 12);
  check("Failure counted", today.werkzeugFehler === 3);
  check("Quota counted", Math.abs(today.fehlerquote - 0.25) < 1e-9);
  check("Day-to-day model calls", today.modellAufrufe === 7);
  check("Tokens summed up", today.tokenRein === 50_000 && today.tokenRaus === 4_000);
  /*
   * 30,000 from the cache at 50,000 freshly paid ones does NOT mean 60%. `pure' is the freshly paid
   * input WITHOUT cache — the whole input is 50,000 + 30,000 = 80,000, so the odds are 37.5%. A
   * quota above 100% is not an inaccurate figure, but an impossible one.
   */
  check(
    "Cache quota at the WHOLE entrance, not the newly paid",
    Math.abs(today.cacheQuote - 30_000 / 80_000) < 1e-9,
  );
  check("Permits counted", today.freigabenGefragt === 2 && today.freigabenErteilt === 1);
  check("Reported", today.meldungenNeu === 1);
  check("Disturbances counted", today.stoerungen === 1);

  const k = await metrics(14);
  check("Open permits are in a state next to it", k.jetzt.freigabenOffen === 1);
  check("Open messages also included", k.jetzt.meldungenOffen === 1);
}

// 1b. A quota may NEVER exceed 100 % konzept konzept
/*
 * The case that was in the dashboard: more cache read than freshly paid, which is the normal case
 * for good caching — and it came out with the wrong bill 104%.
 */
clear();
{
  globalThis.__daten.kosten.push({
    tag: tagFrom(new Date()), provider: "anthropic", model: "opus",
    aufrufe: 20, rein: 5_000, raus: 2_000, ausCache: 120_000, inCache: 0,
  });
  const row = await timeSeries(14);
  const q = row.at(-1).cacheQuote;
  check("the quota remains at or below 100 %;", q !== null && q <= 1);
  check("And is very high here, as it should be", q > 0.9);
  check(
    "It is estimated that 120,000 out of 125,000",
    Math.abs(q - 120_000 / 125_000) < 1e-9,
  );
}

// A quota of three calls is not a quota konzept • — - –
clear();
{
  for (let i = 0; i < 3; i++) {
    globalThis.__daten.erfahrungen.push({
      werkzeug: "x", kontext: "", gelungen: false, grund: "", createdAt: beforeDays(0),
    });
  }
  const row = await timeSeries(14);
  check(
    "under ten calls there is NO quota, not 100%",
    row.at(-1).fehlerquote === null,
  );
  check("Therefore, nothing is reported", anomalies(row).length === 0);
}

// 3. Median, not mean ++ —
/*
 * Twelve quiet days with 10% error, a single total failure with 100%, and today 30%. The mean of the
 * previous days would be about 17% — then 30% would not be 15 points above it and the result would
 * NOT come. The median is 10%, and that's why it comes.
 */
{
  const buildValue = (quote, calls = 20) => ({ fehlerquote: quote, werkzeugAufrufe: calls, werkzeugFehler: Math.round(quote * calls), cacheQuote: null, tokenRein: 0, tokenRaus: 0, stoerungen: 0, tag: "x" });
  const row = [
    ...Array.from({ length: 12 }, () => buildValue(0.1)),
    buildValue(1.0),
    buildValue(0.3),
  ];
  const b = anomalies(row, new Date());
  const hits = b.find((x) => x.kennzahl === "werkzeug-fehlerquote");
  check("The outlier does not postpone normalcy", Boolean(hits));
  check("The usual is 10%, not 17%.", hits && Math.abs(hits.ueblich - 0.1) < 1e-9);
  check("The sentence calls both numbers", hits && /30 %/.test(hits.satz) && /10 %/.test(hits.satz));
}

// Small rashes are not findings
{
  const buildValue = (q) => ({ fehlerquote: q, werkzeugAufrufe: 20, werkzeugFehler: q * 20, cacheQuote: null, tokenRein: 0, tokenRaus: 0, stoerungen: 0, tag: "x" });
  const row = [...Array.from({ length: 10 }, () => buildValue(0.1)), buildValue(0.2)];
  check(
    "from 10% to 20% is not yet a result",
    anomalies(row, new Date()).every((x) => x.kennzahl !== "werkzeug-fehlerquote"),
  );
  const row2 = [...Array.from({ length: 10 }, () => buildValue(0.1)), buildValue(0.45)];
  const b2 = anomalies(row2, new Date()).find((x) => x.kennzahl === "werkzeug-fehlerquote");
  check("from 10% to 45% is a warning", b2?.schwere === "warnung");
}

// Checks
/*
 * Without weighting, every morning would be a finding and every evening would be none, the same
 * dates, two times — the finding may come only once.
 */
{
  const buildValue = (tokens, disruptions = 0) => ({ fehlerquote: null, werkzeugAufrufe: 0, werkzeugFehler: 0, cacheQuote: null, tokenRein: tokens, tokenRaus: 0, stoerungen: disruptions, tag: "x" });
  const row = [...Array.from({ length: 10 }, () => buildValue(1_000_000)), buildValue(600_000)];

  const morgens = new Date(Date.UTC(2026, 8, 2, 6, 0, 0));   // 25 % of the day
  const evening = new Date(Date.UTC(2026, 8, 2, 22, 0, 0));   // 92 % of the day
  check("at 06:00 UTC is a quarter of the day is over", Math.abs(shareDesTages(morgens) - 0.25) < 1e-9);

  const b1 = anomalies(row, morgens).find((x) => x.kennzahl === "tokenverbrauch");
  const b2 = anomalies(row, evening).find((x) => x.kennzahl === "tokenverbrauch");
  check("600k to 06:00 are more than double the usual — Finding", Boolean(b1));
  check("same 600k to 22:00 are unobtrusive - no findings", !b2);
}

// Two hours ago UTC there are no quantities konzept — ÷ – -
{
  const buildValue = (tokens) => ({ fehlerquote: null, werkzeugAufrufe: 0, werkzeugFehler: 0, cacheQuote: null, tokenRein: tokens, tokenRaus: 0, stoerungen: 0, tag: "x" });
  const row = [...Array.from({ length: 10 }, () => buildValue(1_000_000)), buildValue(900_000)];
  const night = new Date(Date.UTC(2026, 8, 2, 0, 30, 0));
  check(
    "at 00:30 nothing is said about quantities",
    anomalies(row, night).every((x) => x.kennzahl !== "tokenverbrauch"),
  );

  // Quotas already: they are standardized and do not need the time.
  const q = (v) => ({ fehlerquote: v, werkzeugAufrufe: 20, werkzeugFehler: v * 20, cacheQuote: null, tokenRein: 0, tokenRaus: 0, stoerungen: 0, tag: "x" });
  const rowQ = [...Array.from({ length: 10 }, () => q(0.05)), q(0.5)];
  check(
    "an error rate is also noticeable at 00:30 at night",
    anomalies(rowQ, night).some((x) => x.kennzahl === "werkzeug-fehlerquote"),
  );
}

// What is failing today is — ++ — ++
clear();
{
  const today = new Date();
  for (let i = 0; i < 20; i++) {
    globalThis.__daten.erfahrungen.push({
      werkzeug: "browser_do", kontext: "kunde.de", gelungen: false,
      grund: i < 4 ? "Zeitüberschreitung nach 30 s" : "Element nicht gefunden",
      createdAt: today,
    });
  }
  globalThis.__daten.erfahrungen.push({
    werkzeug: "web_search", kontext: "", gelungen: false, grund: "einmalig", createdAt: today,
  });

  const k = await metrics(14);
  const worst = k.schlechtesteWerkzeuge[0];
  check("Tool and context are the key", worst?.schluessel === "browser_do@kunde.de");
  check("The failures are counted", worst?.fehler === 20);
  check("And the most common reason is", worst?.grund === "Element nicht gefunden");
  check(
    "One failure does not establish a pattern",
    k.schlechtesteWerkzeuge.every((w) => w.schluessel !== "web_search"),
  );
}

// Lukas is told — Anna only at a warning —
clear();
{
  const today = new Date();
  // Ten quiet days ago, today a break-in.
  for (let tag = 1; tag <= 10; tag++) {
    for (let i = 0; i < 20; i++) {
      globalThis.__daten.erfahrungen.push({
        werkzeug: "web_search", kontext: "", gelungen: i > 0, grund: "x", createdAt: beforeDays(tag),
      });
    }
  }
  for (let i = 0; i < 20; i++) {
    globalThis.__daten.erfahrungen.push({
      werkzeug: "browser_do", kontext: "kunde.de", gelungen: i < 6,
      grund: "Element nicht gefunden", createdAt: today,
    });
  }

  const text = await metricsHint();
  check("The indication comes", text.length > 0);
  check("and name the tool, not just the number", /browser_do@kunde\.de/.test(text));
  check("with the reason", /Element nicht gefunden/.test(text));

  const count = await reportAnomalies();
  check("Anna gets a message", count === 1 && globalThis.__gemeldet.length === 1);
  check(
    "the subject is bearing the IDENTIFICATION so that the repetition lock is effective",
    globalThis.__gemeldet[0].betreff === "Auffällig: werkzeug-fehlerquote",
  );
  check(
    "and no measured value in the subject that changes daily",
    !/%|\d\d/.test(globalThis.__gemeldet[0].betreff),
  );
}

// A clue alone does NOT awaken Anna —
clear();
{
  const today = new Date();
  for (let tag = 1; tag <= 10; tag++) {
    for (let i = 0; i < 20; i++) {
      globalThis.__daten.erfahrungen.push({
        werkzeug: "web_search", kontext: "", gelungen: i > 1, grund: "x", createdAt: beforeDays(tag),
      });
    }
  }
  // Today, 30% instead of 10% — twenty points above that: hint, no warning.
  for (let i = 0; i < 20; i++) {
    globalThis.__daten.erfahrungen.push({
      werkzeug: "web_search", kontext: "", gelungen: i >= 6, grund: "x", createdAt: today,
    });
  }
  const k = await metrics(14);
  check("The result is an indication", k.auffaelligkeiten.some((a) => a.schwere === "hinweis"));
  check("Luke reads him", (await metricsHint()).length > 0);
  check("Anna is NOT awakened for this", (await reportAnomalies()) === 0);
}

// Without a database, the barrel does not tip.
globalThis.__dbKaputt = true;
{
  check("The message is empty instead of throwing", (await metricsHint()) === "");
  check("and nothing is reported", (await reportAnomalies()) === 0);
}
globalThis.__dbKaputt = false;

if (errorValue > 0) process.exit(1);
console.log(
  "OK — Key figures: median instead of mean, day weighted, small amounts silent, Anna only for warnings.",
);
