// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { priceOf, rateFor } from "@workspace/lukas-core/usage/prices";
import { storedRequests } from "@workspace/lukas-core/usage/reconcile";
import type { Call, Job } from "./usage-analysis";

// Integer micro-USD until the final division. Never add holds to charges or
// fill a missing provider price with a catalogue estimate.
function sum(values: (number | null)[]) {
  if (!values.length) return null;
  let total = 0;
  for (const value of values) {
    if (value === null || value < 0 || !Number.isSafeInteger(value) || !Number.isSafeInteger(total += value)) return null;
  }
  return total;
}

export function taskCost(jobs: Job[], calls: Call[], complete: boolean) {
  const members = new Set(jobs.map(j => j.id));
  const attempts = new Map<string, number>(), children = new Map<string, number>();
  for (const c of calls) attempts.set(c.auftragId, (attempts.get(c.auftragId) ?? 0) + 1);
  for (const j of jobs) if (j.parentId) children.set(j.parentId, (children.get(j.parentId) ?? 0) + 1);
  const counters = jobs.map(j => j.messung?.meter);
  const countsMatch = jobs.every(j => {
    const m = j.messung?.meter;
    return (!j.parentId || members.has(j.parentId)) && (!m ||
      (m.attempts === (attempts.get(j.id) ?? 0) && m.children === (children.get(j.id) ?? 0)));
  }) && calls.every(c => members.has(c.auftragId));
  const usable = complete && countsMatch && jobs.length > 0;
  const rows = storedRequests(calls);
  const estimates = rows.map((row, i) => {
    const c = calls[i];
    const route = rateFor({ provider: c.provider, model: c.nachweis?.gemeldetesModell || c.model });
    if (!row.usage || route.basis === "fallback") return null;
    // The provider may count additional output (e.g. reasoning) only in total_tokens.
    const total = c.nachweis?.usage?.total_tokens;
    const tokens = { ...row.usage };
    if (typeof total === "number" && Number.isSafeInteger(total)) {
      const remaining = total - tokens.fresh! - tokens.read! - tokens.write!;
      if (remaining < tokens.output!) return null;
      tokens.output = remaining;
    }
    return priceOf(tokens, route.rate);
  });
  const tracked = counters.every(Boolean);
  return {
    calls: calls.length, failedCalls: calls.filter(c => c.status !== "ok").length,
    cacheRead: sum(calls.map(c => c.cacheLesen)), cacheWrite: sum(calls.map(c => c.cacheSchreiben)),
    searches: tracked ? counters.reduce((n, m) => n + m!.searches, 0) : null,
    compactResults: tracked ? counters.reduce((n, m) => n + m!.compactResults, 0) : null,
    countsMatch, tracked,
    estimatedMicros: usable ? sum(estimates) : null,
    reportedMicros: usable ? sum(rows.map(r => r.reportedMicros)) : null,
  };
}

type Task = { kosten: ReturnType<typeof taskCost>; abnahme: { ergebnis: string } | null };
export function costSummary(tasks: Task[]) {
  const solved = tasks.filter(t => t.abnahme?.ergebnis === "erfolgreich").length;
  const reviewed = tasks.filter(t => t.abnahme?.ergebnis === "erfolgreich" || t.abnahme?.ergebnis === "fehlgeschlagen").length;
  const estimates = sum(tasks.map(t => t.kosten.estimatedMicros));
  const reports = sum(tasks.map(t => t.kosten.reportedMicros));
  const perSuccess = (value: number | null) => value !== null && reviewed === tasks.length && solved > 0
    ? value / solved / 1_000_000 : null;
  return {
    tasks: tasks.length, reviewed, solved,
    calls: tasks.reduce((n, t) => n + t.kosten.calls, 0),
    failedCalls: tasks.reduce((n, t) => n + t.kosten.failedCalls, 0),
    missing: tasks.filter(t => t.kosten.estimatedMicros === null).length,
    uncheckedCounts: tasks.filter(t => !t.kosten.tracked).length,
    searches: sum(tasks.map(t => t.kosten.searches)),
    compactResults: sum(tasks.map(t => t.kosten.compactResults)),
    estimatedMicros: estimates, reportedMicros: reports,
    estimatedUsdPerSolved: perSuccess(estimates), reportedUsdPerSolved: perSuccess(reports),
  };
}
