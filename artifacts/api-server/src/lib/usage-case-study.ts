// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from 'node:crypto';
import { db, tageskostenTable as dailyCostsTable, liveVerbrauchTable as liveUsageTable, verbrauchAuftraege as usageJobs, verbrauchAufrufe as usageCalls, verbrauchAbnahmen as usageReviews } from '@workspace/db';
import { and, gte, lt, lte, inArray, isNull, or, eq, desc, like } from 'drizzle-orm';
import { verbrauchLeeren as usageClear } from './usage-source';
import { verbrauchsZeitraum as usagePeriod, type ZeitraumInput as PeriodInput } from './usage-period';
import { werteVerbrauchAus as valuesUsageOff, vergleicheVerbrauch as compareUsage, belegHash as receiptHash } from './usage-analysis';
import { fasseVerbrauchZusammen as summarizeUsageTogether } from './usage-report';
import { METHODIK as METHODOLOGY, messRevision } from './usage-methodology';
import { betreiberName as operatorName } from "./operator";
const LIMIT = 20_000;
function notTruncated<T>(rows: T[]): T[] { if (rows.length>LIMIT) throw new RangeError('Zu viele Belege. Kleineren Zeitraum wählen; es wird nichts still gekürzt.'); return rows; }
async function caseStudiesReport(input: PeriodInput = {}) {
  const now = new Date(); const z = usagePeriod(input,now);
  const since = new Date(z.vergleichVon+'T00:00:00Z');
  await usageClear();
  // One repeatable-read snapshot: totals, individual receipts and acceptances share one database state.
  const sources = await db.transaction(async tx => {
    const cost = notTruncated(await tx.select().from(dailyCostsTable).where(and(gte(dailyCostsTable.tag,z.vergleichVon),lte(dailyCostsTable.tag,z.bis))).orderBy(dailyCostsTable.tag,dailyCostsTable.provider,dailyCostsTable.model,dailyCostsTable.quelle).limit(LIMIT+1));
    const live = notTruncated(await tx.select().from(liveUsageTable).where(and(gte(liveUsageTable.gestartetAt,since),lt(liveUsageTable.gestartetAt,z.bisExklusiv))).orderBy(liveUsageTable.id).limit(LIMIT+1));
    const imWindow = notTruncated(await tx.select().from(usageCalls).where(and(gte(usageCalls.gestartetAt,since),lt(usageCalls.gestartetAt,z.bisExklusiv))).orderBy(usageCalls.id).limit(LIMIT+1));
    const rootIds = [...new Set(imWindow.map(c=>c.rootId))];
    const jobs = notTruncated(await tx.select().from(usageJobs).where(or(
      and(gte(usageJobs.gestartetAt,since),lt(usageJobs.gestartetAt,z.bisExklusiv)),
      rootIds.length ? inArray(usageJobs.rootId,rootIds) : undefined,
    )).orderBy(usageJobs.id).limit(LIMIT+1));
    const allRoots = [...new Set([...rootIds,...jobs.map(a=>a.rootId)])];
    const calls = allRoots.length ? notTruncated(await tx.select().from(usageCalls).where(inArray(usageCalls.rootId,allRoots)).orderBy(usageCalls.id).limit(LIMIT+1)) : imWindow;
    const reviews = allRoots.length ? notTruncated(await tx.select().from(usageReviews).where(and(inArray(usageReviews.rootId,allRoots),lte(usageReviews.erstelltAt,now))).orderBy(usageReviews.id).limit(LIMIT+1)) : [];
    return { kosten: cost,live,auftraege: jobs,aufrufe: calls,abnahmen: reviews };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
  const current = valuesUsageOff(sources.auftraege,sources.aufrufe,sources.abnahmen,z.von,z.bis,now);
  const before = valuesUsageOff(sources.auftraege,sources.aufrufe,sources.abnahmen,z.vergleichVon,z.vergleichBis,now);
  const dailySums = (sourceValue:string,until:string) => summarizeUsageTogether(sources.kosten,sources.live,z.tage,new Date(until+'T12:00:00Z'));
  const sums = { aktuell: dailySums(z.von,z.bis), vorher: dailySums(z.vergleichVon,z.vergleichBis) };
  const comparison = (part: typeof current, sums: ReturnType<typeof dailySums>) => {
    const providerDays = sums.modelle.reduce((s,r)=>s+r.gesamt,0);
    const singleReceipts = part.bereiche.filter(r=>r.provider!=='local' || process.env.LUKAS_LOCAL_BILLABLE==='true').reduce((s,r)=>s+r.gesamt,0);
    return { tagessumme: providerDays, einzelBelege: singleReceipts, differenz: singleReceipts-providerDays,
      passt: singleReceipts===providerDays, hinweis:'Interner Summenabgleich, kein Provider-Rechnungsabgleich. Tagesbuchung und Aufrufstart können bei Mitternacht auf verschiedene Tage fallen.' };
  };
  const comparisonValue = compareUsage(current,before);
  const payload = { version:2, stand:now.toISOString(), revision:messRevision(), methodik:METHODOLOGY, aktuell: current, vorher: before, vergleich: comparisonValue,
    summen: sums, abgleich:{aktuell:comparison(current,sums.aktuell),vorher:comparison(before,sums.vorher)}, quellen: sources };
  return { ...payload, nachweis: { algorithmus:'sha256', serialisierung:'rekursiv-sortierte-json-schluessel-v1', sha256:receiptHash(payload), umfang:'JSON ohne das Feld nachweis; Objektschlüssel rekursiv lexikographisch sortieren; Arrayreihenfolge bewahren; JSON.stringify ohne Einrückung. Belege enthalten keine Prompt- oder Antworttexte. Hash belegt Unverändertheit eines gesicherten Exports, keine externe Beglaubigung.' } };
}
async function takeJobFrom(rootId: string, input: unknown) {
  if (!input || typeof input!=='object') throw new RangeError('Abnahme mit Ergebnis, Prüfer und Beleg erforderlich.');
  const v = input as Record<string,unknown>;
  if (!['erfolgreich','fehlgeschlagen'].includes(String(v.ergebnis)) || typeof v.beleg!=='string' || !v.beleg.trim() || v.beleg.length>4000 ||
    typeof v.pruefer!=='string' || !v.pruefer.trim() || v.pruefer.length>120) throw new RangeError('Ergebnis erfolgreich/fehlgeschlagen, Prüfer und Beleg erforderlich.');
  await usageClear();
  const [a] = await db.select().from(usageJobs).where(and(eq(usageJobs.id,rootId),isNull(usageJobs.parentId))).limit(1);
  if (!a) throw new RangeError('Auftrag nicht gefunden.');
  if (!a.beendetAt) throw new RangeError('Auftrag ist noch nicht abgeschlossen.');
  const [row] = await db.insert(usageReviews).values({id:randomUUID(),rootId,ergebnis:String(v.ergebnis),beleg:v.beleg.trim(),pruefer:v.pruefer.trim()}).returning();
  return row;
}
/*
 * Thumbs up/down in the chat is Operator's judgment of exactly one job. Up to now it only landed in
 * the learning memory; the acceptance table remained empty (0 of 30 applications taken off), and
 * "successfully completed" could never be counted. Now the rating is also posted as acceptance of
 * the order from which the response came: the most recent chat order of that conversation that
 * started before the response.
 */
async function reviewOffChatRating(conversationId: number, messageId: number, messageAt: Date, gut: boolean, note: string) {
  const [a] = await db.select({ id: usageJobs.id }).from(usageJobs)
    .where(and(eq(usageJobs.conversationId, conversationId), isNull(usageJobs.parentId), lte(usageJobs.gestartetAt, messageAt)))
    .orderBy(desc(usageJobs.gestartetAt)).limit(1);
  if (!a) return null;
  const existing = await db.select({ id: usageReviews.id }).from(usageReviews)
    .where(and(eq(usageReviews.rootId, a.id), like(usageReviews.pruefer, '% (Chat-Bewertung)'))).limit(1);
  if (existing.length) return null;
  return takeJobFrom(a.id, { ergebnis: gut ? 'erfolgreich' : 'fehlgeschlagen', pruefer: `${operatorName()} (Chat-Bewertung)`,
    beleg: `Chat-Bewertung der Antwort #${messageId}${note.trim() ? ': ' + note.trim().slice(0, 1000) : ''}` });
}
function formatCaseStudy(b: Awaited<ReturnType<typeof caseStudiesReport>>) {
  return JSON.stringify({stand:b.stand,zeitzone:'UTC',methodik:b.methodik,nachweis:b.nachweis,
    aktuell:{zeitraum:b.aktuell.zeitraum,bereiche:b.aktuell.bereiche,abdeckung:b.aktuell.abdeckung},
    vorher:{zeitraum:b.vorher.zeitraum,bereiche:b.vorher.bereiche,abdeckung:b.vorher.abdeckung},vergleich:b.vergleich,abgleich:b.abgleich,
    hinweis:'Rohbelege über GET /api/lukas/verbrauch/fallstudie mit denselben Datumsgrenzen exportieren. Ohne gültige Fallabnahme keine belastbare Effizienzbehauptung.'});
}

// Preserve the existing module API for consumers.
export { caseStudiesReport as fallstudienBericht };
export { takeJobFrom as nehmeAuftragAb };
export { reviewOffChatRating as abnahmeAusChatBewertung };
export { formatCaseStudy as formatiereFallstudie };
