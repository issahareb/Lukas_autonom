// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libUsageAnalysisMessages as localizedCopy } from "../locales/de";
import { createHash } from 'node:crypto';
import { taskCost, costSummary } from "./solution-cost";
import { METHODOLOGY } from './usage-methodology';
import { usagePeriod } from './usage-period';
import { priceOf, rateFor } from "@workspace/lukas-core/usage/prices";
import { matchRequests, reconcileRequests, storedRequests } from "@workspace/lukas-core/usage/reconcile";
type Measurement = { version: number; revision: string | null; aufgabenart: string; meter?: { attempts: number; children: number; searches: number; compactResults: number }; promptHash?: string; fallstudie?: { serie: string; fall: string; abnahme: string } };
export type Job = { id: string; rootId: string; parentId: string | null; quelle: string; status: string; gestartetAt: Date; beendetAt: Date | null; messung: Measurement | null };
export type Call = { id: string; rootId: string; auftragId: string; provider: string; model: string; quelle: string; phase: string; status: string; eingabe: number | null; ausgabe: number | null; cacheLesen: number | null; cacheSchreiben: number | null; dauerMs: number; gestartetAt: Date; nachweis: { version: number; search?: { feeMicros: number }; profil?: string; gemeldetesModell?: string; nurBeleg?: boolean; requestId?: string; accountRef?: string; usage?: Record<string,unknown>; heldMicros?: number } | null; kontext?: unknown };
export type Review = { id: string; rootId: string; ergebnis: string; beleg: string; pruefer: string; erstelltAt: Date };
export function receiptSerialisation(value: unknown): string {
  return JSON.stringify(value,(_key,v)=>v && typeof v==='object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v);
}
export function receiptHash(value: unknown): string { return createHash('sha256').update(receiptSerialisation(value)).digest('hex'); }
export function callMeasured(c: Call): boolean {
  const known = (value: number | null) => value !== null && Number.isSafeInteger(value) && value >= 0;
  return known(c.eingabe) && known(c.ausgabe) && known(c.cacheLesen) &&
    (known(c.cacheSchreiben) || (c.provider === 'openai' && c.cacheSchreiben == null));
}
const totalValue = (c: Call) => (c.eingabe ?? 0) + (c.ausgabe ?? 0) + (c.cacheLesen ?? 0) + (c.cacheSchreiben ?? 0);

/** Keep the same definition of a complete receipt on both report screens.
 * Retain the individual partial records; never silently treat them as free. */
export function measuredUsage(calls: readonly Call[]) {
  let total = 0, missing = 0;
  const seen = new Set<string>();
  for (const call of calls) {
    const key = receiptSerialisation(call);
    if (seen.has(key)) continue;
    seen.add(key);
    if (callMeasured(call)) total += totalValue(call);
    else missing++;
  }
  return { gesamt: total, ohneMesswert: missing };
}

function appendRow<T>(groups: Map<string, T[]>, key: string, value: T) {
  const values = groups.get(key);
  if (values) values.push(value);
  else groups.set(key, [value]);
}

/** One pass, preserving the original order of each root's calls. */
export function byRoot<T extends {rootId: string}>(rows: readonly T[]) {
  const index = new Map<string, T[]>();
  for (const row of rows) appendRow(index, row.rootId, row);
  return index;
}
const median = (xs: number[]) => { const a = [...xs].sort((a,b)=>a-b); return a.length ? (a[Math.floor((a.length-1)/2)] + a[Math.floor(a.length/2)]) / 2 : null; };
/** Divide only after summing all attempts, including failed jobs and helpers.
 * A missing amount makes that series unknown. Never mix provider reports
 * with estimates or use the budget's punitive fallback rate for statistics. */
function usdPerSuccess(micros: readonly (number | null)[], successes: number): number | null {
  if (!successes || !micros.length) return null;
  let sum = 0;
  for (const n of micros) {
    if (n === null || n < 0 || !Number.isSafeInteger(n) || !Number.isSafeInteger(sum + n)) return null;
    sum += n;
  }
  return sum / 1_000_000 / successes;
}

export function analyzeUsage(jobs: Job[], rawCalls: Call[], reviews: Review[], sourceValue: string, until: string, now = new Date()) {
  const z = usagePeriod({von: sourceValue,bis: until},now);
  const inWindow = rawCalls.filter(c => c.gestartetAt >= z.seit && c.gestartetAt < z.bisExklusiv);
  const reconciliation = reconcileRequests(storedRequests(inWindow));
  const reported = new Map(reconciliation.byTask.map(row => [row.taskId, row.reportedMicros]));
  const {retained, conflicts} = matchRequests(storedRequests(rawCalls));
  // Keep the original raw rows in the signed export. Do not rank any run
  // with conflicting ownership or costs as cheaper on the legacy screen.
  const callsValue = retained.map(index=>conflicts.has(index) ?
    {...rawCalls[index],eingabe:null,ausgabe:null,cacheLesen:null,cacheSchreiben:null} : rawCalls[index]);
  const calls = callsValue.filter(c => c.gestartetAt >= z.seit && c.gestartetAt < z.bisExklusiv);
  const roots = jobs.filter(a => !a.parentId && a.gestartetAt >= z.seit && a.gestartetAt < z.bisExklusiv);
  const jobsById = new Map(jobs.map(a => [a.id,a]));
  const rows = new Map<string, { kanal: string; aufgabenart: string; model: string; provider: string; phase: string; aufrufe: number; gemessen: number; ohneMesswert: number; eingabe: number; ausgabe: number; cacheLesen: number; cacheSchreiben: number; gesamt: number; fehler: number; fallback: number; ms: number }>();
  for (const c of calls) {
    const kind = jobsById.get(c.auftragId)?.messung?.aufgabenart ?? 'unbekannt';
    const key = JSON.stringify([c.quelle,kind,c.provider,c.model,c.phase]);
    const r = rows.get(key) ?? { kanal: c.quelle, aufgabenart: kind, model: c.model, provider: c.provider, phase: c.phase, aufrufe: 0, gemessen: 0, ohneMesswert: 0, eingabe: 0, ausgabe: 0, cacheLesen: 0, cacheSchreiben: 0, gesamt: 0, fehler: 0, fallback: 0, ms: 0 };
    r.aufrufe++; r.fehler += Number(c.status !== 'ok'); r.fallback += Number(c.phase === 'fallback'); r.ms += c.dauerMs;
    if (callMeasured(c)) { r.gemessen++; r.eingabe += c.eingabe!; r.ausgabe += c.ausgabe!; r.cacheLesen += c.cacheLesen!; r.cacheSchreiben += c.cacheSchreiben ?? 0; r.gesamt += totalValue(c); }
    else r.ohneMesswert++;
    rows.set(key,r);
  }
  const callsByRoot = byRoot(callsValue), childrenByRoot = byRoot(jobs), reviewsByRoot = new Map<string, Review>();
  for(const r of reviews) {
    if(r.erstelltAt>now) continue;
    const old=reviewsByRoot.get(r.rootId);
    if(!old || r.erstelltAt>old.erstelltAt || (r.erstelltAt.getTime()===old.erstelltAt.getTime() && r.id>old.id)) reviewsByRoot.set(r.rootId,r);
  }
  const details = roots.map(a => {
    const cs = callsByRoot.get(a.id) ?? [];
    // Acceptance known at this snapshot. Archived reports keep their original acceptance state.
    const review = reviewsByRoot.get(a.id) ?? null;
    const children = childrenByRoot.get(a.id) ?? [];
    const complete = Boolean(a.beendetAt && a.beendetAt <= z.bisExklusiv && children.every(c => c.beendetAt && c.beendetAt <= z.bisExklusiv));
    const fullMeasured = cs.length > 0 && cs.every(c => callMeasured(c) && c.nachweis?.version === 2 && !c.nachweis.nurBeleg && c.gestartetAt >= z.seit && c.gestartetAt < z.bisExklusiv);
    return { ...a, aufrufIds: cs.map(c=>c.id).sort(), ...measuredUsage(cs),
      kosten: taskCost(children, cs, complete && fullMeasured),
      abgeschlossen: complete, vollGemessen: fullMeasured, abnahme: review, modelle: [...new Set(cs.map(c=>`${c.provider}:${c.model}`))].sort(),
      dauerMs: a.beendetAt ? a.beendetAt.getTime()-a.gestartetAt.getTime() : null };
  });
  const groups = new Map<string, typeof details>();
  for (const a of details) {
    const f = a.messung?.fallstudie;
    const key = JSON.stringify([a.quelle,a.messung?.aufgabenart ?? 'unbekannt',f?.serie ?? null,f?.fall ?? null,f?.abnahme ?? null,a.messung?.promptHash ?? null]);
    appendRow(groups,key,a);
  }
  const groupsValue = [...groups].map(([key,as]) => {
    const a = as[0]; const f = a.messung?.fallstudie;
    const confirmed = as.filter(a=>a.abnahme?.ergebnis === 'erfolgreich').length;
    const checked = as.filter(a=>a.abnahme).length;
    const tokens = as.reduce((s,a)=>s+a.gesamt,0);
    const completeValue = as.every(a=>a.abgeschlossen && a.vollGemessen && a.abnahme);
    const attempts = as.flatMap(job => callsByRoot.get(job.id) ?? []);
    const priced = completeValue && confirmed > 0 && z.vollstaendig &&
      as.every(job => ['erfolgreich', 'fehlgeschlagen'].includes(job.abnahme!.ergebnis)) &&
      attempts.every(c => jobsById.get(c.auftragId)?.rootId === c.rootId);
    const anbieterUsdJeErfolg = priced ? usdPerSuccess(as.map(job => reported.get(job.id) ?? null), confirmed) : null;
    const tokenUsdJeErfolg = priced ? usdPerSuccess(attempts.map(c => {
      const { rate, basis } = rateFor(c);
      if (basis === "fallback") return null;
      return priceOf({ fresh: c.eingabe, output: c.ausgabe, read: c.cacheLesen, write: c.cacheSchreiben }, rate);
    }), confirmed) : null;
    const suchUsdJeErfolg = priced && attempts.some(c => c.nachweis?.search)
      ? usdPerSuccess(attempts.map(c => c.nachweis?.search ? c.nachweis.search.feeMicros : 0), confirmed) : null;
    return { key, kosten: costSummary(as), kanal: a.quelle, anbieterUsdJeErfolg, tokenUsdJeErfolg, suchUsdJeErfolg, aufgabenart: a.messung?.aufgabenart ?? 'unbekannt', serie: f?.serie ?? null, fall: f?.fall ?? null,
      abnahme: f?.abnahme ?? null, auftraege: as.length, bestaetigt: confirmed, geprueft: checked, vollstaendig: completeValue,
      kontrollierterFall: Boolean(f && a.messung?.promptHash), tokens, tokensJeErfolg: confirmed && completeValue ? tokens/confirmed : null,
      erfolgsquote: checked ? confirmed/checked : null, medianDauerMs: median(as.map(a=>a.dauerMs).filter((x): x is number=>x!==null)),
      modelle: [...new Set(as.flatMap(a=>a.modelle))].sort(), auftragIds: as.map(a=>a.id).sort() };
  });
  const reviewed = details.filter(a => a.abnahme);
  const kosten = {
    all: costSummary(details),
    reviewed: costSummary(reviewed),
    discovery: costSummary(reviewed.filter(a => (a.kosten.searches ?? 0) > 0)),
  };
  return { zeitraum: z, kosten, reconciliation, bereiche: [...rows.values()].sort((a,b)=>b.gesamt-a.gesamt), gruppen: groupsValue, auftraege: details,
    abdeckung: { aufrufe: calls.length, gemessen: calls.filter(callMeasured).length, ohneMesswert: calls.filter(c=>!callMeasured(c)).length,
      ohneAuftrag: calls.filter(c=>!jobsById.has(c.auftragId)).length, ohneNachweis: calls.filter(c=>c.nachweis?.version!==2).length,
      nurBeleg: calls.filter(c=>c.nachweis?.nurBeleg).length, auftraege: roots.length, abgenommen: details.filter(a=>a.abnahme).length,
      nichtAbgeschlossen: details.filter(a=>!a.abgeschlossen).length }, methodik: METHODOLOGY };
}
export function compareUsage(current: ReturnType<typeof analyzeUsage>, before: ReturnType<typeof analyzeUsage>) {
  const keys = [...new Set([...current.gruppen,...before.gruppen].map(g=>g.key))];
  return keys.map(key => {
    const newValue = current.gruppen.find(g=>g.key===key) ?? null, oldValue = before.gruppen.find(g=>g.key===key) ?? null;
    const reasons: string[] = [];
    if (!newValue || !oldValue) reasons.push(localizedCopy.compareUsageSameCaseMissingPeriodTime);
    if (!current.zeitraum.vollstaendig || !before.zeitraum.vollstaendig) reasons.push(localizedCopy.compareUsageOngoingUtcDayComparison);
    if (!newValue?.kontrollierterFall || !oldValue?.kontrollierterFall) reasons.push(localizedCopy.compareUsageNoPredefinedIdenticalTaskAcceptance);
    if (!newValue?.vollstaendig || !oldValue?.vollstaendig) reasons.push(localizedCopy.compareUsageOpenOrdersMissingProviderValues);
    if ((newValue?.auftraege ?? 0)<3 || (oldValue?.auftraege ?? 0)<3) reasons.push(localizedCopy.compareUsageLessThanThreeRepetitionsPer);
    if (!newValue?.bestaetigt || !oldValue?.bestaetigt) reasons.push(localizedCopy.compareUsageNoConfirmedSuccessLeastOne);
    const delta = newValue?.tokensJeErfolg != null && oldValue?.tokensJeErfolg != null && oldValue.tokensJeErfolg>0 ? (newValue.tokensJeErfolg/oldValue.tokensJeErfolg-1)*100 : null;
    let rating = 'nicht_belastbar';
    if (!reasons.length && delta !== null) {
      if (newValue!.erfolgsquote! < oldValue!.erfolgsquote!) { rating='schlechter'; reasons.push('Niedrigere Erfolgsquote trotz gleicher Abnahme.'); }
      else rating = delta < -5 ? 'besser' : delta > 5 ? 'schlechter' : 'aehnlich';
    }
    const oldPrice = oldValue?.kosten.estimatedUsdPerSolved;
    const newPrice = newValue?.kosten.estimatedUsdPerSolved;
    const costChangePct = !reasons.length && oldPrice != null && oldPrice > 0 && newPrice != null
      ? 100 * (newPrice / oldPrice - 1) : null;
    return { key, costChangePct, kanal: (newValue??oldValue)!.kanal, aufgabenart:(newValue??oldValue)!.aufgabenart, serie:(newValue??oldValue)!.serie, fall:(newValue??oldValue)!.fall,
      bewertung: rating, gruende: reasons, aenderungProzent: delta, aktuell:newValue, vorher:oldValue,
      aussage: localizedCopy.aussageCompareUsageObservationTheseTestedCasesNo };
  });
}

// Preserve the existing module API for consumers.
export type { Job as Auftrag };
export type { Call as Aufruf };
export type { Review as Abnahme };
export { receiptSerialisation as belegSerialisierung };
export { receiptHash as belegHash };
export { callMeasured as aufrufGemessen };
export { analyzeUsage as werteVerbrauchAus };
export { compareUsage as vergleicheVerbrauch };
