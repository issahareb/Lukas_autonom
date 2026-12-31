// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libUsageCaseStudyMessages as localizedCopy } from "../locales/de";
import { randomUUID } from 'node:crypto';
import { db, dailyCostsTable, liveUsageTable, usageJobs, usageCalls, usageReviews } from '@workspace/db';
import { and, gte, lt, lte, inArray, isNull, or, eq, desc, like } from 'drizzle-orm';
import { drainUsageWrites } from './usage-source';
import { usagePeriod, type PeriodInput } from './usage-period';
import { analyzeUsage, compareUsage, receiptHash } from './usage-analysis';
import { summarizeUsage } from './usage-report';
import { METHODOLOGY, measurementRevision } from './usage-methodology';
import { operatorName } from "./operator";
const LIMIT = 20_000;
function notTruncated<T>(rows: T[]): T[] { if (rows.length>LIMIT) throw new RangeError(localizedCopy.notTruncatedTooManyDocumentsChooseShorter); return rows; }
export async function caseStudiesReport(input: PeriodInput = {}) {
  const now = new Date(); const z = usagePeriod(input,now);
  const since = new Date(z.vergleichVon+'T00:00:00Z');
  await drainUsageWrites();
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
  const current = analyzeUsage(sources.auftraege,sources.aufrufe,sources.abnahmen,z.von,z.bis,now);
  const before = analyzeUsage(sources.auftraege,sources.aufrufe,sources.abnahmen,z.vergleichVon,z.vergleichBis,now);
  const dailySums = (sourceValue:string,until:string) => summarizeUsage(sources.kosten,sources.live,z.tage,new Date(until+'T12:00:00Z'));
  const sums = { aktuell: dailySums(z.von,z.bis), vorher: dailySums(z.vergleichVon,z.vergleichBis) };
  const comparison = (part: typeof current, sums: ReturnType<typeof dailySums>) => {
    const providerDays = sums.modelle.reduce((s,r)=>s+r.gesamt,0);
    const singleReceipts = part.bereiche.filter(r=>r.provider!=='local' || process.env.LUKAS_LOCAL_BILLABLE==='true').reduce((s,r)=>s+r.gesamt,0);
    return { tagessumme: providerDays, einzelBelege: singleReceipts, differenz: singleReceipts-providerDays,
      passt: singleReceipts===providerDays, hinweis:localizedCopy.hinweisComparisonInternalSumReconciliationNoProvider };
  };
  const comparisonValue = compareUsage(current,before);
  const payload = { version:2, stand:now.toISOString(), revision:measurementRevision(), methodik:METHODOLOGY, aktuell: current, vorher: before, vergleich: comparisonValue,
    summen: sums, abgleich:{aktuell:comparison(current,sums.aktuell),vorher:comparison(before,sums.vorher)}, quellen: sources };
  return { ...payload, nachweis: { algorithmus:'sha256', serialisierung:'rekursiv-sortierte-json-schluessel-v1', sha256:receiptHash(payload), umfang:localizedCopy.umfangNachweisJsonWithoutFieldProofObject } };
}
export async function recordJobReview(rootId: string, input: unknown) {
  if (!input || typeof input!=='object') throw new RangeError(localizedCopy.takeJobFromAcceptanceResultExaminerDocumentRequired);
  const v = input as Record<string,unknown>;
  if (!['erfolgreich','fehlgeschlagen'].includes(String(v.ergebnis)) || typeof v.beleg!=='string' || !v.beleg.trim() || v.beleg.length>4000 ||
    typeof v.pruefer!=='string' || !v.pruefer.trim() || v.pruefer.length>120) throw new RangeError(localizedCopy.takeJobFromResultErfolgreichFehlgeschlagenExaminerReceipt);
  await drainUsageWrites();
  const [a] = await db.select().from(usageJobs).where(and(eq(usageJobs.id,rootId),isNull(usageJobs.parentId))).limit(1);
  if (!a) throw new RangeError(localizedCopy.takeJobFromOrderNotFound);
  if (!a.beendetAt) throw new RangeError(localizedCopy.takeJobFromOrderNotYetComplete);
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
export async function reviewFromChatRating(conversationId: number, messageId: number, messageAt: Date, positive: boolean, note: string) {
  const [a] = await db.select({ id: usageJobs.id }).from(usageJobs)
    .where(and(eq(usageJobs.conversationId, conversationId), isNull(usageJobs.parentId), lte(usageJobs.gestartetAt, messageAt)))
    .orderBy(desc(usageJobs.gestartetAt)).limit(1);
  if (!a) return null;
  const existing = await db.select({ id: usageReviews.id }).from(usageReviews)
    .where(and(eq(usageReviews.rootId, a.id), like(usageReviews.pruefer, '% (Chat-Bewertung)'))).limit(1);
  if (existing.length) return null;
  return recordJobReview(a.id, { ergebnis: positive ? 'erfolgreich' : 'fehlgeschlagen', pruefer: `${operatorName()} (Chat-Bewertung)`,
    beleg: localizedCopy.belegReviewOffChatRatingAnswer(`${messageId}`, `${note.trim() ? ': ' + note.trim().slice(0, 1000) : ''}`) });
}
export function formatCaseStudy(b: Awaited<ReturnType<typeof caseStudiesReport>>) {
  return JSON.stringify({stand:b.stand,zeitzone:'UTC',methodik:b.methodik,nachweis:b.nachweis,
    aktuell:{kosten:b.aktuell.kosten,zeitraum:b.aktuell.zeitraum,bereiche:b.aktuell.bereiche,abdeckung:b.aktuell.abdeckung},
    vorher:{kosten:b.vorher.kosten,zeitraum:b.vorher.zeitraum,bereiche:b.vorher.bereiche,abdeckung:b.vorher.abdeckung},vergleich:b.vergleich,abgleich:b.abgleich,
    hinweis:localizedCopy.hinweisFormatCaseExportRawDocumentsOverGet});
}

// Preserve the existing module API for consumers.
export { caseStudiesReport as fallstudienBericht };
export { recordJobReview as nehmeAuftragAb };
export { reviewFromChatRating as abnahmeAusChatBewertung };
export { formatCaseStudy as formatiereFallstudie };
