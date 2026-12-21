// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libMetricsMessages as localizedCopy } from "../locales/de";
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
  experiencesTable,
  notifications,
  dailyCostsTable,
} from "@workspace/db";
import { and, eq, gte, ne } from "drizzle-orm";
import { RATING } from "./experience-kind";
import { logger } from "./logger";

const TAG_MS = 24 * 3600 * 1000;

/**
 * Two out of three calls failed, 67% — and yet no results — without that lower limit, surveillance
 * is the loudest on quiet days, and you weigh in the face.
 */
const MINIMUM_QUANTITY = 10;

/** Before the end of this time, a day has begun and is worth nothing. */
const EARLIEST_AFTER_H = 2;

export type DailyValue = {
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

export type Anomaly = {
  /** What was measured as key — for tests and the surface. */
  kennzahl: string;
  heute: number;
  ueblich: number;
  schwere: "hinweis" | "warnung";
  /** The sentence that a person reads. */
  satz: string;
};

export type Metrics = {
  reihe: DailyValue[];
  auffaelligkeiten: Anomaly[];
  /** What is open right now — no course, a state. */
  jetzt: { freigabenOffen: number; meldungenOffen: number };
  /** Tools that fail several times today, with the most common reason. */
  schlechtesteWerkzeuge: Array<{ schluessel: string; fehler: number; grund: string }>;
};

const tagFrom = (d: Date | string): string =>
  (d instanceof Date ? d : new Date(d)).toISOString().slice(0, 10);

function median(valuesValue: number[]): number {
  if (valuesValue.length === 0) return 0;
  const s = [...valuesValue].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** How much of today's UTC day is already over. 0..1. */
export function elapsedDayFraction(nowValue = new Date()): number {
  const midnight = Date.UTC(nowValue.getUTCFullYear(), nowValue.getUTCMonth(), nowValue.getUTCDate());
  return Math.min(1, (nowValue.getTime() - midnight) / TAG_MS);
}

/*
 * The aggregation runs in TypeScript, not SQL. With GROUP BY, it would be cuter and faster, but it
 * would also only be testable with a real database — and then the rule that something is obscure is
 * in a string that doesn't touch a type or test. At fourteen days, that is a few thousand lines;
 * that is cheaper than surveillance that no one trusts.
 */
export async function timeSeries(days = 14): Promise<DailyValue[]> {
  const since = new Date(Date.now() - days * TAG_MS);
  const sinceTag = tagFrom(since);

  const leer = (tag: string): DailyValue => ({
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

  const after: Map<string, DailyValue> = new Map();
  for (let i = days - 1; i >= 0; i--) {
    const tag = tagFrom(new Date(Date.now() - i * TAG_MS));
    after.set(tag, leer(tag));
  }
  const getValue = (tag: string): DailyValue | undefined => after.get(tag);

  const [experiences, cost, approvalsValue, reported, disruptions] = await Promise.all([
    db.select().from(experiencesTable).where(and(gte(experiencesTable.createdAt, since), ne(experiencesTable.werkzeug, RATING))),
    db.select().from(dailyCostsTable).where(gte(dailyCostsTable.tag, sinceTag)),
    db.select().from(approvals).where(gte(approvals.createdAt, since)),
    db.select().from(notifications).where(gte(notifications.createdAt, since)),
    db.select().from(debugLogTable).where(gte(debugLogTable.createdAt, since)),
  ]);

  for (const e of experiences) {
    const t = getValue(tagFrom(e.createdAt));
    if (!t) continue;
    t.werkzeugAufrufe++;
    if (!e.gelungen) t.werkzeugFehler++;
  }

  /*
   * Cache counted separately: the quota is a ratio, and a ratio of sums is something different from
   * the sum of ratios.
   */
  const cache: Map<string, { aus: number; gesamt: number }> = new Map();
  for (const k of cost) {
    const t = getValue(k.tag);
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

  for (const a of approvalsValue) {
    const t = getValue(tagFrom(a.createdAt));
    if (!t) continue;
    t.freigabenGefragt++;
    if (a.status === "allowed" || a.status === "used") t.freigabenErteilt++;
  }

  for (const m of reported) {
    const t = getValue(tagFrom(m.createdAt));
    if (t) t.meldungenNeu++;
  }

  for (const s of disruptions) {
    const t = getValue(tagFrom(s.createdAt));
    if (t) t.stoerungen++;
  }

  for (const t of after.values()) {
    t.fehlerquote =
      t.werkzeugAufrufe >= MINIMUM_QUANTITY ? t.werkzeugFehler / t.werkzeugAufrufe : null;
    const c = cache.get(t.tag);
    /*
     * Capped, and this is not a mistrust of the bill, but of the future: a quota above 100% is
     * always a mistake and it should stand out before it is presented to someone as a measured
     * value. An impossible number in the dashboard costs more trust than a missing one.
     */
    t.cacheQuote = c && c.gesamt > 0 ? Math.min(1, c.aus / c.gesamt) : null;
  }

  return [...after.values()];
}

/*
 * The comparison — and the place where this usually reports nonsense — the day that has begun is
 * more fun than the days before, and when you compare absolute numbers unweighted, you get "much
 * less going on" every morning and nothing every evening. Therefore, the comparison value for
 * QUANTITIES is scaled with the already past share of the day; QUOTAS do not need this, they are
 * already standardized.
 */
export function anomalies(row: DailyValue[], nowValue = new Date()): Anomaly[] {
  if (row.length < 3) return [];
  const today = row[row.length - 1];
  const previousDays = row.slice(0, -1);
  const share = elapsedDayFraction(nowValue);
  const findings: Anomaly[] = [];

  const percent = (v: number) => `${Math.round(v * 100)} %`;

  // Tools fail more often than usual
  const quotas = previousDays.map((t) => t.fehlerquote).filter((q): q is number => q !== null);
  if (today.fehlerquote !== null && quotas.length >= 2) {
    const usual = median(quotas);
    /*
     * At a standard rate of 2%, a doubling to 4% would be an alarm without cause; at 40%, a double
     * would be unattainable and the result would never be obtained.
     */
    if (today.fehlerquote >= usual + 0.15) {
      findings.push({
        kennzahl: "werkzeug-fehlerquote",
        heute: today.fehlerquote,
        ueblich: usual,
        schwere: today.fehlerquote >= usual + 0.3 ? "warnung" : "hinweis",
        satz:
          localizedCopy.satzAnomaliesTodayToolCallsFail(`${percent(today.fehlerquote)}`) +
          localizedCopy.satzAnomalies(`${today.werkzeugFehler}`, `${today.werkzeugAufrufe}`) +
          `${percent(usual)}.`,
      });
    }
  }

  // The cache no longer works – — — — – – –
  const cq = previousDays.map((t) => t.cacheQuote).filter((q): q is number => q !== null);
  if (today.cacheQuote !== null && cq.length >= 2) {
    const usual = median(cq);
    if (usual >= 0.2 && today.cacheQuote <= usual - 0.2) {
      findings.push({
        kennzahl: "cache-quote",
        heute: today.cacheQuote,
        ueblich: usual,
        schwere: "hinweis",
        satz:
          localizedCopy.satzAnomaliesPromptTodayOnlyCache(`${percent(today.cacheQuote)}`) +
          localizedCopy.satzAnomaliesOtherwiseThatGoesStraightThrough(`${percent(usual)}`),
      });
    }
  }

  /*
   * Two hours ago, UTC didn't tell you that: a single run at 00:30 exceeds any scaled expectation.
   */
  if (share * 24 < EARLIEST_AFTER_H) return findings;

  const amountCompare = (
    metric: string,
    value: (t: DailyValue) => number,
    lowerLimit: number,
    sentence: (todayValue: number, expected: number) => string,
  ) => {
    const expected = median(previousDays.map(value)) * share;
    const is = value(today);
    if (is < lowerLimit || expected <= 0) return;
    if (is >= expected * 2) {
      findings.push({
        kennzahl: metric,
        heute: is,
        ueblich: expected,
        schwere: is >= expected * 4 ? "warnung" : "hinweis",
        satz: sentence(is, expected),
      });
    }
  };

  amountCompare(
    "tokenverbrauch",
    (t) => t.tokenGesamt ?? (t.tokenRein + t.tokenRaus),
    100_000,
    (is, expected) =>
      localizedCopy.anomaliesSoFarTokensConsumedTime(`${is.toLocaleString("de-DE")}`) +
      localizedCopy.anomaliesCommon(`${Math.round(expected).toLocaleString("de-DE")}`),
  );

  amountCompare(
    "stoerungen",
    (t) => t.stoerungen,
    5,
    (is, expected) =>
      localizedCopy.anomaliesErrorsErrorLogCommonWould(`${is}`) +
      `${Math.round(expected)}.`,
  );

  return findings;
}

/** The most common failures of today, with the reason — not just the number. */
async function worstTools(): Promise<Metrics["schlechtesteWerkzeuge"]> {
  const today = new Date();
  const midnight = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
  );
  const rows = await db
    .select()
    .from(experiencesTable)
    .where(and(gte(experiencesTable.createdAt, midnight), ne(experiencesTable.werkzeug, RATING)));

  const after = new Map<string, { fehler: number; gruende: Map<string, number> }>();
  for (const r of rows) {
    if (r.gelungen) continue;
    const key = r.kontext ? `${r.werkzeug}@${r.kontext}` : r.werkzeug;
    const e = after.get(key) ?? { fehler: 0, gruende: new Map() };
    e.fehler++;
    const g = (r.grund || localizedCopy.sliceGWithoutReason).slice(0, 160);
    e.gruende.set(g, (e.gruende.get(g) ?? 0) + 1);
    after.set(key, e);
  }

  return [...after.entries()]
    .filter(([, e]) => e.fehler >= 2)
    .sort((a, b) => b[1].fehler - a[1].fehler)
    .slice(0, 5)
    .map(([key, e]) => ({
      schluessel: key,
      fehler: e.fehler,
      grund: [...e.gruende.entries()].sort((a, b) => b[1] - a[1])[0][0],
    }));
}

export async function metrics(days = 14): Promise<Metrics> {
  const row = await timeSeries(days);
  const [pendingApprovals, pendingNotifications, worst] = await Promise.all([
    db.select().from(approvals).where(eq(approvals.status, "pending")),
    db.select().from(notifications).where(eq(notifications.status, "offen")),
    worstTools(),
  ]);

  return {
    reihe: row,
    auffaelligkeiten: anomalies(row),
    jetzt: { freigabenOffen: pendingApprovals.length, meldungenOffen: pendingNotifications.length },
    schlechtesteWerkzeuge: worst,
  };
}

/*
 * What Lukas himself gets to read. That's the difference between a view and a surveillance: a view
 * waiting until someone looks. Here's the next move in the prompt — with the specific tool and the
 * reason why he can do something with it instead of just being alarmed. A daily report on
 * "everything normal" would be text, which he leaves after three days - and then he also leaves the
 * one who says something.
 */
export async function metricsHint(): Promise<string> {
  try {
    const k = await metrics(14);
    if (k.auffaelligkeiten.length === 0) return "";

    const lines = k.auffaelligkeiten.map(
      (a) => `- ${a.schwere === "warnung" ? "WARNUNG" : "Hinweis"}: ${a.satz}`,
    );

    if (k.schlechtesteWerkzeuge.length > 0) {
      lines.push(localizedCopy.metricsHintWhatMostOftenFailsToday);
      for (const w of k.schlechtesteWerkzeuge.slice(0, 3)) {
        lines.push(`  - ${w.schluessel}: ${w.fehler}× — ${w.grund}`);
      }
    }

    return (
      localizedCopy.metricsHintWhatDifferentTodayThanOtherwise(`${lines.join("\n")}`) +
      localizedCopy.metricsHintNotJobButIfNeed +
      localizedCopy.metricsHintNowKnowWhatSAll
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
export async function reportAnomalies(): Promise<number> {
  try {
    const k = await metrics(14);
    const warnings = k.auffaelligkeiten.filter((a) => a.schwere === "warnung");
    if (warnings.length === 0) return 0;

    const { notifyOperator } = await import("./notify");
    let reported = 0;
    for (const a of warnings) {
      const details =
        a.kennzahl === "werkzeug-fehlerquote" && k.schlechtesteWerkzeuge.length > 0
          ? localizedCopy.detailsReportAnomaliesWhatMostOftenFails +
            k.schlechtesteWerkzeuge
              .map((w) => `- ${w.schluessel}: ${w.fehler}× — ${w.grund}`)
              .join("\n")
          : "";
      await notifyOperator({
        betreff: localizedCopy.betreffReportAnomaliesConspicuous(`${a.kennzahl}`),
        text: localizedCopy.reportAnomaliesMeasuredOverLastDaysComparison(`${a.satz}`, `${details}`),
      });
      reported++;
    }
    return reported;
  } catch (err) {
    logger.warn({ err }, "Abnormalities could not be reported");
    return 0;
  }
}

// Preserve the existing module API for consumers.
export type { DailyValue as Tageswert };
export type { Anomaly as Auffaelligkeit };
export type { Metrics as Kennzahlen };
export { elapsedDayFraction as anteilDesTages };
export { timeSeries as zeitreihe };
export { anomalies as auffaelligkeiten };
export { metrics as kennzahlen };
export { metricsHint as kennzahlenHinweis };
export { reportAnomalies as meldeAuffaelligkeiten };
