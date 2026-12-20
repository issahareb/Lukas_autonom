// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { byRoot, measuredUsage } from "./usage-analysis";
import { verbrauchsZeitraum as usagePeriod } from "./usage-period";
import { db, tageskostenTable as dailyCostsTable, liveVerbrauchTable as liveUsageTable, openaiGuthabenTable as openaiBalanceTable, verbrauchAuftraege as usageJobs, verbrauchAufrufe as usageCalls } from "@workspace/db";
import { gte, lt, lte, and, isNull, desc, inArray } from "drizzle-orm";
import { verbrauchLeeren as usageClear } from "./usage-source";

type Cost = {
  tag: string; provider: string; model: string; quelle?: string; aufrufe: number;
  rein: number; raus: number; ausCache: number; inCache: number;
};
type Live = { model: string; quelle: string; sekunden: number | null; beendet: boolean; gestartetAt: Date };
const TAG = 86400000;
function summarizeUsageTogether(cost: Cost[], live: Live[], days = 14, now = new Date()) {
  const dailyValues = Array.from({ length: days }, (_, i) => ({
    tag: new Date(now.getTime() - (days - 1 - i) * TAG).toISOString().slice(0, 10),
    erfasst: false, aufrufe: 0, eingabe: 0, ausgabe: 0, cacheLesen: 0, cacheSchreiben: 0, gesamt: 0,
    liveSekunden: 0, liveSitzungen: 0, liveOhneMesswert: 0, liveOffen: 0,
  }));
  const models = new Map<string, { provider: string; model: string; quelle: string; aufrufe: number;
    eingabe: number; ausgabe: number; cacheLesen: number; cacheSchreiben: number; gesamt: number }>();
  const liveModels = new Map<string, { model: string; quelle: string; sekunden: number; sitzungen: number; ohneMesswert: number; offen: number }>();
  for (const k of cost) {
    const tag = dailyValues.find(t => t.tag === k.tag); if (!tag) continue;
    const source = k.quelle ?? "unzugeordnet";
    const key = JSON.stringify([k.provider, k.model, source]);
    const m = models.get(key) ?? { provider: k.provider, model: k.model, quelle: source,
      aufrufe: 0, eingabe: 0, ausgabe: 0, cacheLesen: 0, cacheSchreiben: 0, gesamt: 0 };
    for (const z of [tag, m]) {
      z.aufrufe += k.aufrufe; z.eingabe += k.rein; z.ausgabe += k.raus;
      z.cacheLesen += k.ausCache; z.cacheSchreiben += k.inCache;
      z.gesamt += k.rein + k.raus + k.ausCache + k.inCache;
    }
    tag.erfasst = true; models.set(key, m);
  }
  for (const l of live) {
    const tag = dailyValues.find(t => t.tag === l.gestartetAt.toISOString().slice(0, 10)); if (!tag) continue;
    const key = JSON.stringify([l.model, l.quelle]);
    const m = liveModels.get(key) ?? { model: l.model, quelle: l.quelle, sekunden: 0, sitzungen: 0, ohneMesswert: 0, offen: 0 };
    tag.liveSitzungen++; m.sitzungen++;
    if (!l.beendet) { tag.liveOffen++; m.offen++; }
    if (l.sekunden === null) { tag.liveOhneMesswert++; m.ohneMesswert++; }
    else { tag.liveSekunden += l.sekunden; m.sekunden += l.sekunden; }
    liveModels.set(key, m);
  }
  return { stand: now.toISOString(), zeitzone: "UTC", tageswerte: dailyValues,
    modelle: [...models.values()].sort((a,b) => b.gesamt-a.gesamt), liveModelle: [...liveModels.values()] };
}

async function usageReport(period: number | {von?: unknown; bis?: unknown} = 14) {
  await usageClear();
  const now = new Date();
  const z = usagePeriod(typeof period === "number" ? {
    von: new Date(now.getTime() - (period-1)*TAG).toISOString().slice(0,10), bis: now.toISOString().slice(0,10),
  } : period,now);
  const days = z.tage; const sinceTag = z.von;
  const [cost, live, balance, jobs] = await Promise.all([
    db.select().from(dailyCostsTable).where(and(gte(dailyCostsTable.tag, sinceTag), lte(dailyCostsTable.tag,z.bis))),
    db.select().from(liveUsageTable).where(and(gte(liveUsageTable.gestartetAt,z.seit),lt(liveUsageTable.gestartetAt,z.bisExklusiv))),
    db.select().from(openaiBalanceTable).limit(1),
    db.select().from(usageJobs).where(and(isNull(usageJobs.parentId), gte(usageJobs.gestartetAt,z.seit), lt(usageJobs.gestartetAt,z.bisExklusiv))).orderBy(desc(usageJobs.gestartetAt)).limit(30),
  ]);
  const callsValue = jobs.length ? await db.select().from(usageCalls).where(inArray(usageCalls.rootId, jobs.map(a => a.id))).orderBy(usageCalls.gestartetAt) : [];
  const callsByRoot = byRoot(callsValue);
  return { ...summarizeUsageTogether(cost, live, days, new Date(z.bis+"T12:00:00Z")), stand:now.toISOString(), zeitraum:z, guthaben: balance[0] ?? null,
    cacheHinweis: "OpenAI meldet keine separate Cache-Schreibzahl. Dort ist 0 in älteren Summen kein separat gemessener Wert. Die Eingabe enthält bereits alle nicht aus dem Cache gelesenen Tokens.",
    auftraege: jobs.map(a => {
      const calls = callsByRoot.get(a.id) ?? [];
      return { ...a, aufrufe: calls, ...measuredUsage(calls) };
    }),
  };
}

function formatUsage(report: ReturnType<typeof summarizeUsageTogether>) {
  const rows = report.modelle;
  return `Dauerhaft erfasster Verbrauch: ${report.tageswerte[0]?.tag} bis ${report.tageswerte.at(-1)?.tag} (UTC), Stand ${report.stand}. Dieselbe Datenquelle wie im Dashboard; Serverneustarts setzen diese Werte NICHT zurück.\n` +
    rows.map(m => `${m.model} [${m.quelle}]: ${m.aufrufe} Aufrufe; frische Eingabe ${m.eingabe}; Ausgabe inkl. Denken ${m.ausgabe}; Cache-Lesen ${m.cacheLesen} (${m.eingabe + m.cacheLesen + m.cacheSchreiben > 0 ? Math.round(100 * m.cacheLesen / (m.eingabe + m.cacheLesen + m.cacheSchreiben)) : 0} % der Eingabe); Cache-Schreiben ${m.provider === "openai" && !m.cacheSchreiben ? "nicht separat gemeldet" : m.cacheSchreiben}; Gesamt ${m.gesamt}.`).join("\n") +
    `\nGesamt: ${rows.reduce((s,m) => s + m.gesamt, 0)} Tokens. Jede gemeldete Kategorie genau einmal. Die Cachequote bezieht sich auf den gesamten gemeldeten Eingang. Fehlende Cacheangaben können im Tagesaggregat wie null erscheinen. Der laufende Auftrag ist noch nicht abgeschlossen. Tage ohne Messung sind kein belegter Nullverbrauch. Telefon-/Live-Minuten und externe Gebühren sind keine Texttokens.`;
}

async function confirmBalance(usd: number, organisation: string) {
  const value = { id: 1, usd, organisation, bestaetigtAt: new Date() };
  const [row] = await db.insert(openaiBalanceTable).values(value)
    .onConflictDoUpdate({ target: openaiBalanceTable.id, set: value }).returning();
  return row;
}

// Preserve the existing module API for consumers.
export { summarizeUsageTogether as fasseVerbrauchZusammen };
export { usageReport as verbrauchsbericht };
export { formatUsage as formatiereVerbrauch };
export { confirmBalance as bestaetigeGuthaben };
