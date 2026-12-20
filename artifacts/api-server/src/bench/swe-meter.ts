// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { withAttemptObserver, type MeasuredAttempt } from "@workspace/lukas-core/usage/job";

type Fallback = {
  usage?: { measured?: boolean; rein: number; raus: number; cacheRead?: number; cacheWrite?: number };
  kostenUsd?: number;
};

export function taskMeter(directory: string) {
  const file = join(directory, "usage.jsonl");
  writeFileSync(file, "", { mode: 0o600, flag: "wx" });
  const totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, knownCostUsd: 0,
    attempts: 0, errors: 0, unpriced: 0, unmeasured: 0, incompleteCache: 0 };
  let writeFailed = false;
  let compensation = 0;
  return {
    get writeFailed() { return writeFailed; },
    totals(): Record<string, number> {
      return { ...totals, ...(totals.attempts && !totals.unpriced ? {costUsd: totals.knownCostUsd} : {}) };
    },
    async call<T extends Fallback>(turn: number, retry: number, model: string, effort: string | undefined, fn: () => Promise<T>) {
      const initial = totals.attempts;
      function capture(record: MeasuredAttempt) {
        totals.attempts++;
        if (record.status === "error") totals.errors++;
        if (record.input === null || record.output === null) totals.unmeasured++;
        if (record.cacheRead === null || record.cacheWrite === null) totals.incompleteCache++;
        for (const key of ["input", "output", "cacheRead", "cacheWrite"] as const) {
          totals[key] += record[key] ?? 0;
        }
        if (record.costUsd === null) totals.unpriced++;
        else {
          const delta = record.costUsd - compensation;
          const next = totals.knownCostUsd + delta;
          compensation = (next - totals.knownCostUsd) - delta;
          totals.knownCostUsd = next;
        }
        try {
          const line = { turn, retry, requestedEffort: effort ?? null, ...record };
          appendFileSync(file, JSON.stringify(line) + "\n", { flush: true });
        } catch { writeFailed = true; }
      }
      let response: T | undefined;
      try {
        response = await withAttemptObserver(capture, fn);
        return response;
      } finally {
        // Injected transports and failures before the first provider dispatch.
        if (initial === totals.attempts) {
          const u = response?.usage;
          const price = response?.kostenUsd;
          const valid = u && u.measured !== false;
          const fresh = valid ? u.rein - (u.cacheRead ?? 0) - (u.cacheWrite ?? 0) : -1;
          capture({ attemptId: randomUUID(), phase: "unobserved", durationMs: 0, reportedModel: null,
            status: response ? "ok" : "error", model, input: fresh >= 0 ? fresh : null,
            output: valid ? u.raus : null, cacheRead: valid ? u.cacheRead ?? null : null,
            cacheWrite: valid ? u.cacheWrite ?? null : null,
            costUsd: typeof price === "number" && price >= 0 && Number.isFinite(price) ? price : null });
        }
      }
    },
  };
}
