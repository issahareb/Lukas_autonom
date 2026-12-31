// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libUsageLogMessages as localizedCopy } from "../locales/de";
import { receiptHash, analyzeUsage } from './usage-analysis';
import type { caseStudiesReport } from './usage-case-study';
type Report = Awaited<ReturnType<typeof caseStudiesReport>>;
type Basis = { berichtId: string; sha256: string; stand: string; version: number };

function isoWeek(tag: string): string {
  const d = new Date(tag + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const year = d.getUTCFullYear();
  const n = Math.ceil(((d.getTime() - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
  return `${year}-KW${String(n).padStart(2, '0')}`;
}

/** Derived log views retain the archive's proof and snapshot. Never combine
 * overlapping daily archives or publish prompts, criteria or review references. */
export function archiveLogData(basis: Basis, b: Report): Record<string, unknown>[] {
  const { nachweis: evidence, ...payload } = b;
  if (basis.sha256 !== evidence.sha256 || receiptHash(payload) !== basis.sha256 || basis.stand !== b.stand) {
    throw new Error(localizedCopy.archiveLogDataConsumptionArchiveShaDataStatus);
  }
  const rows: Record<string, unknown>[] = [];
  const add = (data: Record<string, unknown>) => rows.push({ ...basis, ...data });
  add({ art: 'gesamt', revision: b.revision, zeitraum: b.aktuell.zeitraum, vorher: b.vorher.zeitraum,
    abdeckung: b.aktuell.abdeckung, abgleich: b.abgleich, grenzen: b.methodik.grenzen });
  for (const area of b.aktuell.bereiche) add({ art: 'bereich', bereich: area });
  for (const v of b.vergleich) {
    const summary = (g: typeof v.aktuell) => g ? {
      auftraege: g.auftraege, bestaetigt: g.bestaetigt, geprueft: g.geprueft, tokens: g.tokens,
      anbieterUsdJeErfolg: g.anbieterUsdJeErfolg ?? null, tokenUsdJeErfolg: g.tokenUsdJeErfolg ?? null, suchUsdJeErfolg: g.suchUsdJeErfolg ?? null,
      tokensJeErfolg: g.tokensJeErfolg, vollstaendig: g.vollstaendig, modelle: g.modelle,
    } : null;
    add({ art: 'vergleich', kanal: v.kanal, aufgabenart: v.aufgabenart, serie: v.serie, fall: v.fall,
      fallSchluessel: receiptHash(v.key), bewertung: v.bewertung, gruende: v.gruende,
      aktuell: summary(v.aktuell), vorher: summary(v.vorher), aenderungProzent: v.aenderungProzent });
  }
  // JSONB archives contain ISO strings even though live reports contain Dates.
  const jobs = b.quellen.auftraege.map(a => ({ ...a, gestartetAt: new Date(a.gestartetAt), beendetAt: a.beendetAt ? new Date(a.beendetAt) : null }));
  const calls = b.quellen.aufrufe.map(c => ({ ...c, gestartetAt: new Date(c.gestartetAt) }));
  const reviews = b.quellen.abnahmen.map(a => ({ ...a, erstelltAt: new Date(a.erstelltAt) }));
  const daysValue = [...b.summen.vorher.tageswerte, ...b.summen.aktuell.tageswerte];
  const weeks = new Map<string, string[]>();
  for (const t of daysValue) { const w = isoWeek(t.tag); weeks.set(w, [...(weeks.get(w) ?? []), t.tag]); }
  for (const [week, days] of weeks) {
    const unique = [...new Set(days)].sort(), sourceValue = unique[0], until = unique.at(-1)!;
    const covered = new Set(unique);
    const part = analyzeUsage(jobs.filter(a => a.parentId || covered.has(a.gestartetAt.toISOString().slice(0,10))),
      calls.filter(c => covered.has(c.gestartetAt.toISOString().slice(0,10))), reviews, sourceValue, until, new Date(b.stand));
    add({ art: 'kalenderwoche', woche: week, zeitzone: 'UTC', von: sourceValue, bis: until, abgedeckteTage: unique,
      vollstaendig: unique.length === 7 && part.zeitraum.vollstaendig,
      bereiche: part.bereiche, abdeckung: part.abdeckung,
      live: daysValue.filter(t => t.tag >= sourceValue && t.tag <= until).map(t => ({ tag: t.tag, sekunden: t.liveSekunden,
        sitzungen: t.liveSitzungen, ohneMesswert: t.liveOhneMesswert, offen: t.liveOffen })),
      hinweis: localizedCopy.hinweisArchiveLogArchiveWindowsOnlyMissingWeekdays });
  }
  return rows;
}

// Preserve the existing module API for consumers.
export { archiveLogData as archivLogDaten };
