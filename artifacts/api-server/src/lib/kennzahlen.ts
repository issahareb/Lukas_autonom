// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Time series — and the sentence that pronounces it. WHAT HAS HAPPENED HERE was not the measurement.
 * The numbers are long in the database: every tool output in `lukas_experiences`, every model call
 * in `Lukas_day cost`, every approval, every message, every failure. You could calculate whether
 * today is more than yesterday, but no one has calculated, and a key figure that you MUST ask for to
 * see is not a key figure in the company, but an archive. So here are two things, and the second is
 * the real one: time series() — which was, day after day, inaccuracies() — what is not true about it
 * today, in whole stools. One disastrous day pulls the mean so high that nothing is left after that
 * — right when you need it most. NO NEW TABLE. It would have been tempting to write a measurement
 * point away every hour. But the raw data is there and it's written anyway; a second truth next to
 * it could differ from the first one, and then you believe the wrong one.
 */
import { db } from "@workspace/db";
import {
  approvals,
  debugLogTable,
  erfahrungenTable,
  meldungen,
  tageskostenTable,
} from "@workspace/db";
import { eq, gte } from "drizzle-orm";
import { logger } from "./logger";

const TAG_MS = 24 * 3600 * 1000;

/**
 * Two out of three calls failed, 67% — and yet no results — without that lower limit, surveillance
 * is the loudest on quiet days, and you weigh in the face.
 */
const MINDESTMENGE = 10;

/** Before the end of this time, a day has begun and is worth nothing. */
const FRUEHESTENS_NACH_H = 2;

export type Tageswert = {
  /** UTC date, "2026-09-02". Same limit as in the daily budget. */
  tag: string;
  werkzeugAufrufe: number;
  werkzeugFehler: number;
  /** 0..1, or zero if too few calls — then it is not meaningful. */
  fehlerquote: number | null;
  modellAufrufe: number;
  tokenRein: number;
  tokenRaus: number;
  tokenCache: number;
  tokenGesamt: number;
  verbrauchErfasst: boolean;
  /** Percentage of input tokens that came out of the cache. 0..1, zero without calls. */
  cacheQuote: number | null;
  freigabenGefragt: number;
  freigabenErteilt: number;
  meldungenNeu: number;
  stoerungen: number;
};

export type Auffaelligkeit = {
  /** What was measured as key — for tests and the surface. */
  kennzahl: string;
  heute: number;
  ueblich: number;
  schwere: "hinweis" | "warnung";
  /** The sentence that a person reads. */
  satz: string;
};

export type Kennzahlen = {
  reihe: Tageswert[];
  auffaelligkeiten: Auffaelligkeit[];
  /** What is open right now — no course, a state. */
  jetzt: { freigabenOffen: number; meldungenOffen: number };
  /** Tools that fail several times today, with the most common reason. */
  schlechtesteWerkzeuge: Array<{ schluessel: string; fehler: number; grund: string }>;
};

const tagVon = (d: Date | string): string =>
  (d instanceof Date ? d : new Date(d)).toISOString().slice(0, 10);

function median(werte: number[]): number {
  if (werte.length === 0) return 0;
  const s = [...werte].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** How much of today's UTC day is already over. 0..1. */
export function anteilDesTages(jetzt = new Date()): number {
  const mitternacht = Date.UTC(jetzt.getUTCFullYear(), jetzt.getUTCMonth(), jetzt.getUTCDate());
  return Math.min(1, (jetzt.getTime() - mitternacht) / TAG_MS);
}

/*
 * The aggregation runs in TypeScript, not SQL. With GROUP BY, it would be cuter and faster, but it
 * would also only be testable with a real database — and then the rule that something is obscure is
 * in a string that doesn't touch a type or test. At fourteen days, that is a few thousand lines;
 * that is cheaper than surveillance that no one trusts.
 */
export async function zeitreihe(tage = 14): Promise<Tageswert[]> {
  const seit = new Date(Date.now() - tage * TAG_MS);
  const seitTag = tagVon(seit);

  const leer = (tag: string): Tageswert => ({
    tag,
    werkzeugAufrufe: 0,
    werkzeugFehler: 0,
    fehlerquote: null,
    modellAufrufe: 0,
    tokenRein: 0,
    tokenRaus: 0,
    tokenCache: 0,
    tokenGesamt: 0,
    verbrauchErfasst: false,
    cacheQuote: null,
    freigabenGefragt: 0,
    freigabenErteilt: 0,
    meldungenNeu: 0,
    stoerungen: 0,
  });

  const nach: Map<string, Tageswert> = new Map();
  for (let i = tage - 1; i >= 0; i--) {
    const tag = tagVon(new Date(Date.now() - i * TAG_MS));
    nach.set(tag, leer(tag));
  }
  const hol = (tag: string): Tageswert | undefined => nach.get(tag);

  const [erfahrungen, kosten, freigaben, gemeldet, stoerungen] = await Promise.all([
    db.select().from(erfahrungenTable).where(gte(erfahrungenTable.createdAt, seit)),
    db.select().from(tageskostenTable).where(gte(tageskostenTable.tag, seitTag)),
    db.select().from(approvals).where(gte(approvals.createdAt, seit)),
    db.select().from(meldungen).where(gte(meldungen.createdAt, seit)),
    db.select().from(debugLogTable).where(gte(debugLogTable.createdAt, seit)),
  ]);

  for (const e of erfahrungen) {
    const t = hol(tagVon(e.createdAt));
    if (!t) continue;
    t.werkzeugAufrufe++;
    if (!e.gelungen) t.werkzeugFehler++;
  }

  /*
   * Cache counted separately: the quota is a ratio, and a ratio of sums is something different from
   * the sum of ratios.
   */
  const cache: Map<string, { aus: number; gesamt: number }> = new Map();
  for (const k of kosten) {
    const t = hol(k.tag);
    if (!t) continue;
    t.modellAufrufe += k.aufrufe;
    t.tokenRein += k.rein;
    t.tokenRaus += k.raus;
    t.tokenCache += k.ausCache + k.inCache;
    t.tokenGesamt += k.rein + k.raus + k.ausCache + k.inCache;
    t.verbrauchErfasst = true;
    /*
     * The denominator is the whole entrance, not the newly paid one. `rein` means in model-client.ts
     * expressly "freshly paid entrance, WITHOUT what came out of the cache". If you divide by pure,
     * you count the read versus the unread — and you get over 100% with a good cache. That's exactly
     * what it said in the dashboard: 104 percent. The whole input is pure + read + written. This is
     * how read_usage has always calculated; here it was wrong, and the number was thus not only
     * inaccurate, but impossible.
     */
    const c = cache.get(k.tag) ?? { aus: 0, gesamt: 0 };
    c.aus += k.ausCache;
    c.gesamt += k.rein + k.ausCache + k.inCache;
    cache.set(k.tag, c);
  }

  for (const a of freigaben) {
    const t = hol(tagVon(a.createdAt));
    if (!t) continue;
    t.freigabenGefragt++;
    if (a.status === "allowed" || a.status === "used") t.freigabenErteilt++;
  }

  for (const m of gemeldet) {
    const t = hol(tagVon(m.createdAt));
    if (t) t.meldungenNeu++;
  }

  for (const s of stoerungen) {
    const t = hol(tagVon(s.createdAt));
    if (t) t.stoerungen++;
  }

  for (const t of nach.values()) {
    t.fehlerquote =
      t.werkzeugAufrufe >= MINDESTMENGE ? t.werkzeugFehler / t.werkzeugAufrufe : null;
    const c = cache.get(t.tag);
    /*
     * Capped, and this is not a mistrust of the bill, but of the future: a quota above 100% is
     * always a mistake and it should stand out before it is presented to someone as a measured
     * value. An impossible number in the dashboard costs more trust than a missing one.
     */
    t.cacheQuote = c && c.gesamt > 0 ? Math.min(1, c.aus / c.gesamt) : null;
  }

  return [...nach.values()];
}

/*
 * The comparison — and the place where this usually reports nonsense — the day that has begun is
 * more fun than the days before, and when you compare absolute numbers unweighted, you get "much
 * less going on" every morning and nothing every evening. Therefore, the comparison value for
 * QUANTITIES is scaled with the already past share of the day; QUOTAS do not need this, they are
 * already standardized.
 */
export function auffaelligkeiten(reihe: Tageswert[], jetzt = new Date()): Auffaelligkeit[] {
  if (reihe.length < 3) return [];
  const heute = reihe[reihe.length - 1];
  const vortage = reihe.slice(0, -1);
  const anteil = anteilDesTages(jetzt);
  const befunde: Auffaelligkeit[] = [];

  const prozent = (v: number) => `${Math.round(v * 100)} %`;

  // Tools fail more often than usual
  const quoten = vortage.map((t) => t.fehlerquote).filter((q): q is number => q !== null);
  if (heute.fehlerquote !== null && quoten.length >= 2) {
    const ueblich = median(quoten);
    /*
     * At a standard rate of 2%, a doubling to 4% would be an alarm without cause; at 40%, a double
     * would be unattainable and the result would never be obtained.
     */
    if (heute.fehlerquote >= ueblich + 0.15) {
      befunde.push({
        kennzahl: "werkzeug-fehlerquote",
        heute: heute.fehlerquote,
        ueblich,
        schwere: heute.fehlerquote >= ueblich + 0.3 ? "warnung" : "hinweis",
        satz:
          `Heute scheitern ${prozent(heute.fehlerquote)} der Werkzeugaufrufe ` +
          `(${heute.werkzeugFehler} von ${heute.werkzeugAufrufe}). Üblich sind ` +
          `${prozent(ueblich)}.`,
      });
    }
  }

  // The cache no longer works – — — — – – –
  const cq = vortage.map((t) => t.cacheQuote).filter((q): q is number => q !== null);
  if (heute.cacheQuote !== null && cq.length >= 2) {
    const ueblich = median(cq);
    if (ueblich >= 0.2 && heute.cacheQuote <= ueblich - 0.2) {
      befunde.push({
        kennzahl: "cache-quote",
        heute: heute.cacheQuote,
        ueblich,
        schwere: "hinweis",
        satz:
          `Vom Prompt kommen heute nur ${prozent(heute.cacheQuote)} aus dem Cache, ` +
          `sonst ${prozent(ueblich)}. Das schlägt direkt auf die Rechnung durch.`,
      });
    }
  }

  /*
   * Two hours ago, UTC didn't tell you that: a single run at 00:30 exceeds any scaled expectation.
   */
  if (anteil * 24 < FRUEHESTENS_NACH_H) return befunde;

  const mengeVergleichen = (
    kennzahl: string,
    wert: (t: Tageswert) => number,
    untergrenze: number,
    satz: (heuteWert: number, erwartet: number) => string,
  ) => {
    const erwartet = median(vortage.map(wert)) * anteil;
    const ist = wert(heute);
    if (ist < untergrenze || erwartet <= 0) return;
    if (ist >= erwartet * 2) {
      befunde.push({
        kennzahl,
        heute: ist,
        ueblich: erwartet,
        schwere: ist >= erwartet * 4 ? "warnung" : "hinweis",
        satz: satz(ist, erwartet),
      });
    }
  };

  mengeVergleichen(
    "tokenverbrauch",
    (t) => t.tokenGesamt ?? (t.tokenRein + t.tokenRaus),
    100_000,
    (ist, erwartet) =>
      `Bis jetzt ${ist.toLocaleString("de-DE")} Tokens verbraucht — um diese Uhrzeit ` +
      `wären ${Math.round(erwartet).toLocaleString("de-DE")} üblich.`,
  );

  mengeVergleichen(
    "stoerungen",
    (t) => t.stoerungen,
    5,
    (ist, erwartet) =>
      `${ist} Störungen im Fehlerprotokoll, üblich wären um diese Zeit ` +
      `${Math.round(erwartet)}.`,
  );

  return befunde;
}

/** The most common failures of today, with the reason — not just the number. */
async function schlechtesteWerkzeuge(): Promise<Kennzahlen["schlechtesteWerkzeuge"]> {
  const heute = new Date();
  const mitternacht = new Date(
    Date.UTC(heute.getUTCFullYear(), heute.getUTCMonth(), heute.getUTCDate()),
  );
  const rows = await db
    .select()
    .from(erfahrungenTable)
    .where(gte(erfahrungenTable.createdAt, mitternacht));

  const nach = new Map<string, { fehler: number; gruende: Map<string, number> }>();
  for (const r of rows) {
    if (r.gelungen) continue;
    const schluessel = r.kontext ? `${r.werkzeug}@${r.kontext}` : r.werkzeug;
    const e = nach.get(schluessel) ?? { fehler: 0, gruende: new Map() };
    e.fehler++;
    const g = (r.grund || "ohne Grund").slice(0, 160);
    e.gruende.set(g, (e.gruende.get(g) ?? 0) + 1);
    nach.set(schluessel, e);
  }

  return [...nach.entries()]
    .filter(([, e]) => e.fehler >= 2)
    .sort((a, b) => b[1].fehler - a[1].fehler)
    .slice(0, 5)
    .map(([schluessel, e]) => ({
      schluessel,
      fehler: e.fehler,
      grund: [...e.gruende.entries()].sort((a, b) => b[1] - a[1])[0][0],
    }));
}

export async function kennzahlen(tage = 14): Promise<Kennzahlen> {
  const reihe = await zeitreihe(tage);
  const [offeneFreigaben, offeneMeldungen, schlechteste] = await Promise.all([
    db.select().from(approvals).where(eq(approvals.status, "pending")),
    db.select().from(meldungen).where(eq(meldungen.status, "offen")),
    schlechtesteWerkzeuge(),
  ]);

  return {
    reihe,
    auffaelligkeiten: auffaelligkeiten(reihe),
    jetzt: { freigabenOffen: offeneFreigaben.length, meldungenOffen: offeneMeldungen.length },
    schlechtesteWerkzeuge: schlechteste,
  };
}

/*
 * What Lukas himself gets to read. That's the difference between a view and a surveillance: a view
 * waiting until someone looks. Here's the next move in the prompt — with the specific tool and the
 * reason why he can do something with it instead of just being alarmed. A daily report on
 * "everything normal" would be text, which he leaves after three days - and then he also leaves the
 * one who says something.
 */
export async function kennzahlenHinweis(): Promise<string> {
  try {
    const k = await kennzahlen(14);
    if (k.auffaelligkeiten.length === 0) return "";

    const zeilen = k.auffaelligkeiten.map(
      (a) => `- ${a.schwere === "warnung" ? "WARNUNG" : "Hinweis"}: ${a.satz}`,
    );

    if (k.schlechtesteWerkzeuge.length > 0) {
      zeilen.push("  Was heute am häufigsten scheitert:");
      for (const w of k.schlechtesteWerkzeuge.slice(0, 3)) {
        zeilen.push(`  - ${w.schluessel}: ${w.fehler}× — ${w.grund}`);
      }
    }

    return (
      `\n\nWAS HEUTE ANDERS LÄUFT ALS SONST:\n${zeilen.join("\n")}\n` +
      `Das ist kein Auftrag. Aber wenn du gleich dasselbe Werkzeug brauchst, ` +
      `weißt du jetzt, woran es liegt.`
    );
  } catch (err) {
    // A surveillance that tips the barrel it monitors is worse than none.
    logger.warn({ err }, "Key figures not legible — run goes on without them");
    return "";
  }
}

/*
 * And what OPERATORs experience, only warnings, never hints, the threshold is deliberately high: a
 * surveillance that reports twice a week is clicked away after four weeks without being read — and
 * then it still reports, but no one experiences anything anymore. The repetition lock is given:
 * meldeDichInmOperator does not create a second message with the same subject as long as the first
 * is open. Therefore, the subject wears the KENNNBEL and not the measured value – otherwise each
 * percentage point would be a new subject and the block would be ineffective.
 */
export async function meldeAuffaelligkeiten(): Promise<number> {
  try {
    const k = await kennzahlen(14);
    const warnungen = k.auffaelligkeiten.filter((a) => a.schwere === "warnung");
    if (warnungen.length === 0) return 0;

    const { meldeDichBeimBetreiber } = await import("./melden");
    let gemeldet = 0;
    for (const a of warnungen) {
      const details =
        a.kennzahl === "werkzeug-fehlerquote" && k.schlechtesteWerkzeuge.length > 0
          ? `\n\nWas dabei am häufigsten scheitert:\n` +
            k.schlechtesteWerkzeuge
              .map((w) => `- ${w.schluessel}: ${w.fehler}× — ${w.grund}`)
              .join("\n")
          : "";
      await meldeDichBeimBetreiber({
        betreff: `Auffällig: ${a.kennzahl}`,
        text: `${a.satz}${details}\n\nGemessen über die letzten 14 Tage, Vergleich gegen den Median der Vortage.`,
      });
      gemeldet++;
    }
    return gemeldet;
  } catch (err) {
    logger.warn({ err }, "Abnormalities could not be reported");
    return 0;
  }
}
