// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import { libToolBatchMessages as localizedCopy } from "../locales/de";
import { workspaceSearch } from "./workspace-tools";
import { toolArguments } from "@workspace/lukas-core/agent/strict-json";
import { validateArguments, schemaHint } from "@workspace/lukas-core/agent/argument-schema";
import { attemptKey } from "@workspace/lukas-core/agent/attempt-key";
import { isReusableRead, retryAfterMs } from "./read-outcome";
import type OpenAI from "openai";

type Attempt = { name: string; arguments: string };

const COOLDOWN = localizedCopy.cooldownErrorAvailableDueHttpSuspended;
const REPEATED = localizedCopy.repeatedErrorIdenticalCallNotRe;

/** A locally skipped read is not evidence that a different model is needed. */
export function skippedForCooldown(result: string): boolean {
  return result === COOLDOWN;
}

// A command can intentionally return a nonzero exit code (e.g. no match).
// Use it as a soft signal only. Never infer access or retry rights from text.
function commandSetback(call: Attempt, text: string) {
  if (call.name !== "mcp_call" || toolArguments(call.arguments)?.tool !== "exec") return false;
  return /^\[exit -?[1-9]\d*\](?:\r?\n|$)|^\[error(?: -?\d+)?\](?:\s|$)/i.test(text);
}

/** Per-turn guard. Count consecutive failed rounds, not siblings in one batch.
 * Never grant permission to retry; persistent action restrictions still apply. */
export class FailedAttempts {
  private previous = new Map<string, number>();
  private cooldown = new Map<string, number>();
  private stalled = 0;
  private emptySearches = 0;
  private rateNotice = false;
  // Keep the most recent response per read for this turn only. Changed
  // answers (including A -> B -> A) and successful writes count as progress.
  private observations = new Map<string, string>();
  private unchangedRounds = 0;

  private unchanged(key: string, text: string) {
    const digest = createHash("sha256").update(text).digest("hex");
    const identical = this.observations.get(key) === digest;
    this.observations.delete(key);
    this.observations.set(key, digest);
    if (this.observations.size > 32) this.observations.delete(this.observations.keys().next().value!);
    return identical;
  }

  observeError(call: Attempt, error: unknown) {
    if (!isReusableRead(call.name)) return;
    const now = Date.now();
    const delay = retryAfterMs(error, now);
    if (!delay) return;
    const key = attemptKey(call);
    this.cooldown.set(key, Math.max(this.cooldown.get(key) ?? 0, now + delay));
  }

  private waiting(key: string) {
    const until = this.cooldown.get(key);
    if (until === undefined) return false;
    if (until > Date.now()) return true;
    this.cooldown.delete(key);
    return false;
  }

  reason(call: Attempt): string | undefined {
    const key = attemptKey(call);
    if (this.waiting(key)) return COOLDOWN;
    return (this.previous.get(key) ?? 0) >= 2 ? REPEATED : undefined;
  }

  blocked(call: Attempt): boolean { return this.reason(call) !== undefined; }

  record(calls: Attempt[], failed: boolean[], results: readonly string[] = []): {role: "system"; content: string}[] {
    const next = new Map<string, number>();
    const successes = new Set<string>();
    let changeSource = false;
    let emptyInBatch = false;
    let progress = false;
    let rateLimited = false;
    let allUnchanged = calls.length > 0 && calls.length === failed.length && results.length === calls.length;
    for (const [i, call] of calls.entries()) {
      const key = attemptKey(call);
      const text = results[i] ?? "";
      if (failed[i] === false) {
        successes.add(key);
        if (!isReusableRead(call.name)) {
          this.observations.clear();
          allUnchanged = false;
        } else if (!text || !this.unchanged(key, text)) allUnchanged = false;
        const evidence = process.env.LUKAS_ISOLATED_WORKSPACE === "workspace" && call.name === "mcp_call"
          ? workspaceSearch(toolArguments(call.arguments)?.tool, text) : undefined;
        if (evidence === "hits") {
          this.emptySearches = 0;
          changeSource = false;
        }
        if (evidence === "empty") {
          emptyInBatch = true;
          if (++this.emptySearches === 2) changeSource = true;
        }
        if (evidence !== "empty" && !commandSetback(call, text)) progress = true;
      } else if (failed[i] === true) {
        allUnchanged = false;
        if (this.waiting(key) || skippedForCooldown(text)) rateLimited = true;
        else next.set(key, (this.previous.get(key) ?? 0) + 1);
      }
    }
    for (const key of successes) next.delete(key);
    this.previous = next;
    this.stalled = progress || !calls.length || failed.length !== calls.length ? 0 : this.stalled + 1;
    this.unchangedRounds = allUnchanged ? this.unchangedRounds + 1 : 0;
    if (this.unchangedRounds === 2) return [{ role: "system", content:
      "Two rounds returned unchanged evidence. Preserve verified facts and check what is still missing. Use an independent permitted source or report the gap. If waiting for a change, respect the polling interval. Never replay a write to check its outcome." }];
    const repeated = [...next.values()].includes(2);
    if (rateLimited && !this.rateNotice) {
      this.rateNotice = true;
      return [{role:"system", content: localizedCopy.recordHttpPutAffectedSourceRest}];
    }
    if (changeSource && !rateLimited) return [{ role: "system", content:
      "Repeated empty search responses. Save verified facts. Check remaining query allowance, revisit identifiers and use an independent permitted source. Distinguish missing evidence from a negative answer. Never bypass a denial." }];
    if (!repeated && (this.stalled !== 2 || rateLimited || emptyInBatch)) return [];
    return [{
      role: "system",
      content: (repeated ? localizedCopy.recordSameCallHasFailedTwice :
        localizedCopy.recordTwoRoundsErrorSignalsCheck) +
        localizedCopy.recordCheckInputSourceUseAnother +
        localizedCopy.recordIfExternalEffectUnclearJust,
    }];
  }
}

// A provider can return an unexpected call even when the offer was empty.
// Never dispatch malformed arguments as defaults. Policy checks still follow.
export function validateToolCall(
  call: { name: string; arguments: string },
  tools: readonly OpenAI.Chat.Completions.ChatCompletionTool[],
  attempts?: FailedAttempts,
): { input: Record<string, unknown>; hinweis?: string } | { error: string; invalidArguments?: true } {
  const tool = tools.find(t => t.type === "function" && t.function.name === call.name);
  if (!tool || tool.type !== "function")
    return { error: localizedCopy.validateToolCallErrorToolNotReleasedRound };
  const refusal = attempts?.reason(call);
  if (refusal) return { error: refusal };
  const input = toolArguments(call.arguments);
  if (!input) return { error: localizedCopy.validateToolCallErrorToolArgumentsMustValid, invalidArguments: true };
  // Enforce schema: unknown fields do not reach the tool, wrong types, foreign status values and
  // names in identifier fields stop it.
  const checked = validateArguments(input, tool.function.parameters);
  const hint = schemaHint(checked);
  if (checked.fehler.length) return { error: hint!, invalidArguments: true };
  return hint ? { input: checked.input, hinweis: hint } : { input: checked.input };
}

/** Only audited, stateless reads may overlap. Unknown tools are write barriers. */
const PARALLEL_READS = new Set([
  "query_memory", "web_search", "fetch_url", "github_list_repos", "github_read_path",
  // email_read records provenance for its links: it must precede URL fetches.
  "github_search_code", "email_search", "telefon_status", "telefon_kontakte",
  "rueckruf_status", "lese_anfragen", "lese_website_kennzahlen", "website_diagnose", "lese_meldungen", "read_diagnostics", "read_usage", "list_subagents",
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
