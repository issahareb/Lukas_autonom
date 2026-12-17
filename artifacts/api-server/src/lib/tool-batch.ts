// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { toolArguments } from "@workspace/lukas-core/agent/strict-json";
import { pruefeArgumente, schemaHinweis } from "@workspace/lukas-core/agent/argument-schema";
import type OpenAI from "openai";

type Attempt = { name: string; arguments: string };

/** Per-turn guard. Count consecutive failed rounds, not siblings in one batch.
 * Never grant permission to retry; persistent action restrictions still apply. */
export class FailedAttempts {
  private previous = new Map<string, number>();

  private key(call: Attempt) {
    return JSON.stringify([call.name, call.arguments]);
  }

  blocked(call: Attempt): boolean {
    return (this.previous.get(this.key(call)) ?? 0) >= 2;
  }

  record(calls: Attempt[], failed: boolean[]): {role: "system"; content: string}[] {
    const next = new Map<string, number>();
    const successes = new Set<string>();
    for (const [i, call] of calls.entries()) {
      const key = this.key(call);
      if (failed[i] === false) successes.add(key);
      if (failed[i] === true) next.set(key, (this.previous.get(key) ?? 0) + 1);
    }
    for (const key of successes) next.delete(key);
    this.previous = next;
    if (![...next.values()].includes(2)) return [];
    return [{
      role: "system",
      content: "Strategiewechsel erforderlich. Derselbe Aufruf ist zweimal gescheitert. " +
        "Prüfe die Fehlerursache anhand des letzten Ergebnisses. Korrigiere die Eingabe oder " +
        "nutze einen anderen freigegebenen Weg. Bei unklarer Außenwirkung nur den Status prüfen. " +
        "Keine Sperre umgehen. Bearbeite unabhängige Schritte weiter und benenne offene Punkte.",
    }];
  }
}

// A provider can return an unexpected call even when the offer was empty.
// Never dispatch malformed arguments as defaults. Policy checks still follow.
export function validateToolCall(
  call: { name: string; arguments: string },
  tools: readonly OpenAI.Chat.Completions.ChatCompletionTool[],
  attempts?: FailedAttempts,
): { input: Record<string, unknown>; hinweis?: string } | { error: string } {
  const tool = tools.find(t => t.type === "function" && t.function.name === call.name);
  if (!tool || tool.type !== "function")
    return { error: "Fehler: Werkzeug in dieser Runde nicht freigegeben." };
  if (attempts?.blocked(call))
    return { error: "Fehler: identischer Aufruf nach zwei Fehlrunden nicht erneut ausgeführt." };
  const input = toolArguments(call.arguments);
  if (!input) return { error: "Fehler: Werkzeugargumente müssen ein gültiges JSON-Objekt mit eindeutigen Schlüsseln und endlichen Zahlen sein." };
  // Schema erzwingen: unbekannte Felder erreichen das Werkzeug nicht,
  // falsche Typen, fremde Statuswerte und Namen in Kennungsfeldern stoppen es.
  const geprueft = pruefeArgumente(input, tool.function.parameters);
  const hinweis = schemaHinweis(geprueft);
  if (geprueft.fehler.length) return { error: hinweis! };
  return hinweis ? { input: geprueft.input, hinweis } : { input: geprueft.input };
}

/** Only audited, stateless reads may overlap. Unknown tools are write barriers. */
const PARALLEL_READS = new Set([
  "query_memory", "web_search", "fetch_url", "github_list_repos", "github_read_path",
  // email_read records provenance for its links: it must precede URL fetches.
  "github_search_code", "email_search", "telefon_status", "telefon_kontakte",
  "rueckruf_status", "lese_anfragen", "lese_website_kennzahlen", "read_diagnostics", "read_usage", "list_subagents",
  "get_trading_stats", "get_moltbook_activity", "mcp_find_tool",
]);

export function isParallelRead(name: string): boolean { return PARALLEL_READS.has(name); }

/** Results retain call order, even if reads finish in reverse order. */
export async function runToolBatch<C extends { name: string }, R>(
  calls: C[], execute: (call: C) => Promise<R>,
  opts: { signal?: AbortSignal; stopped?: () => boolean; concurrency?: number; budgetedReader?: (c:C) => boolean } = {},
): Promise<R[]> {
  const configured = Number(opts.concurrency ?? process.env.LUKAS_TOOL_CONCURRENCY ?? 4);
  const limit = Number.isFinite(configured) ? Math.min(8, Math.max(1, Math.floor(configured))) : 4;
  const results: R[] = [];
  let index = 0;
  while (index < calls.length) {
    opts.signal?.throwIfAborted();
    if (opts.stopped?.()) break;
    const batch: C[] = [calls[index++]];
    if (isParallelRead(batch[0].name)) {
      while (index < calls.length && batch.length < limit && isParallelRead(calls[index].name)) batch.push(calls[index++]);
    } else if (opts.budgetedReader?.(batch[0])) {
      while (index < calls.length && batch.length < Math.min(3, limit) &&
          opts.budgetedReader(calls[index])) batch.push(calls[index++]);
    }
    // Drain siblings before propagating failure; no background callback can
    // mutate a conversation after its caller has closed the turn.
    const outcomes = await Promise.allSettled(batch.map(async call => {
      opts.signal?.throwIfAborted();
      if (opts.stopped?.()) return { skipped: true as const };
      return { skipped: false as const, result: await execute(call) };
    }));
    opts.signal?.throwIfAborted();
    for (const outcome of outcomes) {
      if (outcome.status === "rejected") throw outcome.reason;
      if (!outcome.value.skipped) results.push(outcome.value.result);
    }
  }
  return results;
}
