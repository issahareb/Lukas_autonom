// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libWorkProgressMessages as localizedCopy } from "../locales/de";
import { protectWorkspaceText, workspaceLogInput } from "./workspace-safety";
import { withWorkspaceEvidence } from "./workspace-evidence";
import { evidenceHash } from "@workspace/lukas-core/agent/execution-evidence";
import { AsyncLocalStorage } from "node:async_hooks";
import { isTaskContinuation } from "./ai/model-router";
import { isFailure } from "./tool-result";
import { logger } from "./logger";
import { isToolFreeTask } from "./tool-selection";
import { isParallelRead } from "./tool-batch";

type Link = Readonly<{ execution?:string; effect?:string; id: number; tool: string; fingerprint: string; conversation: number | null }>;
import type { PlanStep } from "@workspace/lukas-core/agent/step-graph";
type LeaseStamp = {leaseId:string;revision:string;refreshes?:number};
type Step = { coordination?: PlanStep & Partial<LeaseStamp>; id: string; werkzeug: string; eingabe: string; status: string; ergebnis?: string; link?: Link; interrupted?: boolean };
type Journal = { auftrag: string; status: string; schritte: Step[] };
type Previous = "uncertain" | "completed";
type Work = { prior?:Set<string>; scope: string; probe:()=>Promise<void>; journal: Journal; save: () => Promise<void>; recovered: string; held: Map<string, Previous>; turn: Map<string, Step> };
export type StepBinding = {
  previous(tool: string, fingerprint: string): Previous | undefined;
  link(ref: Link): Promise<void>;
};
const current = new AsyncLocalStorage<Work>();
type Call = { id: string; name: string; arguments: string };

function safeText(text: string, limit: number): string {
  return protectWorkspaceText(text).replace(/\bsk-(?:proj-)?[A-Za-z0-9_-]{12,}/g, "[secret]")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+\/-]+/gi, "$1[secret]")
    .slice(0, limit);
}
function safeInput(value: string): string {
  try {
    if (process.env.LUKAS_ISOLATED_WORKSPACE === "workspace")
      return workspaceLogInput(JSON.parse(value)).slice(0, 2000);
    return safeText(JSON.stringify(JSON.parse(value), (key, entry) =>
      /password|passwort|secret|token|api.?key|authorization|credential/i.test(key) ? "[secret]" : entry), 2000);
  } catch { return "[ungueltige JSON-Argumente]"; }
}

/** Stable, bounded evidence for a new context. Never a new source of authority. */
function recoveryContext(journal: Journal): string {
  // Recent reads must not evict an older action whose outcome is unknown.
  const unknown = (step: Step) => step.status === "started" || step.status === "uncertain";
  const recent = [...journal.schritte].reverse();
  const uncertain = recent.filter(unknown);
  const selected = new Map<Step, Step>();
  let size = 0;
  for (const step of [...uncertain, ...recent.filter(step => !unknown(step))]) {
    // Never reuse a previous lease's read in a fresh run. The new parent
    // must read it again under its own permissions and source versions.
    if (step.coordination?.leaseId && step.coordination.kind !== "writer") continue;
    const entry = { id: step.id, werkzeug: step.werkzeug, eingabe: step.eingabe.slice(0, 500), ergebnis: step.ergebnis?.slice(0, 1500),
      status: unknown(step) ? "uncertain" : step.status };
    const cost = JSON.stringify(entry).length;
    if (size + cost > 10_000) continue;
    size += cost;
    selected.set(step, entry);
  }
  const steps = journal.schritte.flatMap(step => selected.get(step) ?? []);
  const omittedUnknown = uncertain.filter(step => !selected.has(step)).length;
  // JSON is escaped so tool results cannot close the source delimiter.
  const evidence = JSON.stringify({ auftrag: journal.auftrag.slice(0, 2000), status: journal.status,
    ungeklaertAusgelassen: omittedUnknown, insgesamt: journal.schritte.length, ausgelassen: journal.schritte.length - steps.length, schritte: steps })
    .replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
  return "\n<work_progress>\n" + evidence + "\n</work_progress>\n" +
    localizedCopy.recoveryContextTheseAreSavedReceiptsNot +
    localizedCopy.recoveryContextNotBlindlyRepeatActionsAlready +
    localizedCopy.recoveryContextCheckActualStatusExternalAction +
    (omittedUnknown ? localizedCopy.recoveryContextUnexplainedOperationsAreMissingExcerpt : "") +
    localizedCopy.recoveryContextSpecifyOpenFailedStepsExplicitly;
}

export function workProgressContext(): string { return current.getStore()?.recovered ?? ""; }
export function workProgressTask(fallback: string): string {
  const work = current.getStore();
  if (!work) return fallback;
  // A new/legacy journal may contain only "weiter" while chat history still
  // resolves the real task. Keep that resolved task for routing and the next
  // checkpoint; a concrete persisted task remains authoritative on recovery.
  if (isTaskContinuation(work.journal.auftrag) && fallback.trim() && !isTaskContinuation(fallback)) {
    work.journal.auftrag = fallback;
  }
  return work.journal.auftrag;
}
export function workProgressStatus(status: string): void { const work = current.getStore(); if (work) work.journal.status = status; }

/** Reserve all calls before running any. No automatic replay of effects. */
export async function planWorkBatch(calls: Call[]): Promise<void> {
  const work = current.getStore(); if (!work) return;
  if (!work.scope.startsWith("conversation:") && work.journal.schritte.length + calls.length > 2000) throw new Error(localizedCopy.planWorkBatchWorkingJournalFullNewOrder);
  // Provider call IDs can start over on reconnect. A stale call must never
  // select a persisted step, even if a model copies the ID verbatim.
  const ids = new Set(work.turn.keys());
  for (const call of calls) {
    if (!call.id || ids.has(call.id)) throw new Error(localizedCopy.planWorkBatchToolIdMissingAlreadyPresent);
    ids.add(call.id);
  }
  for (const call of calls) {
    const step = { id: call.id, werkzeug: protectWorkspaceText(call.name), eingabe: safeInput(call.arguments), status: "pending" };
    work.turn.set(call.id, step);
    work.journal.schritte.push(step);
  }
  await work.save();
}

export async function recordExecutionPlan(calls:readonly {id?:string}[],steps:readonly PlanStep[],stamp?:LeaseStamp) {
  const work=current.getStore();
  if (!work) return false;
  for (const [i,call] of calls.entries()) {
    const row=call.id ? work.turn.get(call.id) : undefined;
    if(!row || row.status!=="pending" || !steps[i]) throw Error("Plan does not match pending work.");
    row.coordination=stamp ? {...steps[i],...stamp} : steps[i];
  }
  await work.save();
  return true;
}

export async function probeWorkLease(contractId:string) {
  const work=current.getStore();
  if(!work || work.scope!=="autonomie:"+contractId) throw Error("Missing parent work lease.");
  await work.probe();
}

export async function refreshKnowledgeRead(id:string,leaseId:string) {
  const work=current.getStore();
  const step=work?.turn.get(id);
  if(!work || !step || step.werkzeug!=="firmenwissen_lesen" || step.link || step.status!=="returned"
    || step.coordination?.kind!=="read" || step.coordination.leaseId!==leaseId || step.coordination.refreshes)
    throw Error("Read no longer eligible for refresh.");
  step.coordination.refreshes=1;
  step.status="pending";
  delete step.ergebnis;
  await work.save();
}

export async function startWorkStep(call: Call): Promise<StepBinding | undefined> {
  const work = current.getStore(); if (!work) return;
  const step = work.turn.get(call.id);
  if (!step || step.status !== "pending") throw new Error(localizedCopy.startWorkStepWorkStepHasAlreadyStarted);
  if(!isParallelRead(call.name) && work.prior?.has(JSON.stringify([step.werkzeug,step.eingabe])))
    throw Error("Previously executed action. Check the original receipt.");
  step.status = "started";
  // This write is awaited BEFORE dispatch. Persistence failure stops effects.
  await work.save();
  return {
    previous: (tool, fingerprint) => work.held.get(JSON.stringify([tool, fingerprint])),
    async link(ref) {
      if (step.link || step.status !== "started") throw Error("Work step is no longer available");
      step.link = { ...ref };
      await work.save();
    },
  };
}

export async function finishWorkStep(call: Call, result: string, failed: boolean | "cancelled" = false): Promise<void> {
  const work = current.getStore(); if (!work) return;
  const step = work.turn.get(call.id);
  if (!step) throw new Error(localizedCopy.finishWorkStepWorkMissingJournal);
  let explicitlyUncertain = false;
  try { explicitlyUncertain = ["uncertain", "unklar"].includes(JSON.parse(result)?.status); } catch { /* Legacy text result. */ }
  // A transport exception after a write may mean the provider acted before
  // its response was lost. Never turn that uncertainty into a retry mandate.
  step.status = failed === "cancelled" ? "cancelled" : failed
    ? isParallelRead(call.name) ? "failed" : "uncertain"
    : explicitlyUncertain ? "uncertain" : isFailure(result) ? "failed" : "returned";
  step.ergebnis = safeText(result, 8000);
  await work.save();
}

/*
 * On real Postgres it is double-mapped; on PGlite (lib/db/pglite.mjs) all connections share one
 * session, where the Advisory Lock does not exclude two trains in the same process.
 */
const runningScopes = new Set<string>();

// Only reuse an interrupted journal in this exact scope. A new task, an
// identifier or a request to repeat a write must not inherit the previous job.
function resumesInterruptedWork(text: string): boolean {
  const request = text.trim();
  // Allow a follow-up check, but no new operation or destination.
  const [resume, check = "", ...more] = request.split(/[.!]\s+/u);
  if (more.length || !/^(?:|(?:prüfe|kontrolliere|verify|check)\s+(?:(?:den|das|the|current|tatsächlichen|aktuellen)\s+){0,2}(?:status|zustand|stand|result|state|ergebnis)(?:\s+(?:und|and)\s+(?:belege|bestätige|dokumentiere|report|confirm)\s+(?:(?:den|das|the)\s+)?(?:status|result|ergebnis))?[.!]?)$/iu.test(check)) return false;
  return /^(?:bitte )?setze? (?:den|meinen|unseren) (?:begonnenen|laufenden|unterbrochenen|vorherigen|letzten) (?:[\p{L}-]*auftrag|vorgang|job) fort[.!]?$/iu.test(resume)
    || /^(?:please )?(?:resume|continue) (?:the |my )?(?:interrupted|previous|unfinished) (?:task|job|operation)(?: and (?:check|verify) (?:the )?(?:status|result|state))?[.!]?$/i.test(resume);
}

/** A connection-scoped lock also protects overlapping deploys and releases on crash. */
type ChatLease={recover:boolean;verify:()=>Promise<void>};
export async function withWorkProgress<T>(scope: string | undefined, task: string, fn: () => Promise<T>,lease?:ChatLease): Promise<T> {
  const run = fn;
  fn = () => withWorkspaceEvidence(task, run);
  if (!scope || !process.env.DATABASE_URL || process.env.LUKAS_WORK_PROGRESS === "false" || (!lease && isToolFreeTask(task))) return current.exit(fn);
  if (runningScopes.has(scope)) throw new Error(localizedCopy.withWorkProgressOrderAlreadyBeingProcessedPlease);
  runningScopes.add(scope);
  try { return await withDbLock(scope, task, fn,lease); } finally { runningScopes.delete(scope); }
}

async function withDbLock<T>(scope: string, task: string, fn: () => Promise<T>,lease?:ChatLease): Promise<T> {
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10_000, keepAlive: true });
  let lockHeld = false;
  let connectionError: Error | undefined;
  client.on("error", error => { connectionError = error; });
  try {
    await client.connect();
    const lock = await client.query("SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok", ["lukas-work:" + scope]);
    lockHeld = lock.rows[0]?.ok === true;
    if (!lockHeld) throw new Error(localizedCopy.withWorkProgressOrderAlreadyBeingProcessedPlease);
    await lease?.verify();
    const { rows } = await client.query<Journal>("SELECT auftrag, status, schritte FROM lukas_arbeitsfortschritt WHERE scope=$1", [scope]);
    const previous = rows[0];
    const autonomous = scope === "autonomie" || scope.startsWith("autonomie:");
    if(lease?.recover && (!previous || ["answered","cancelled"].includes(previous.status)))throw Error("Missing interrupted work journal");
    const resume = Boolean(previous && (lease?.recover || isTaskContinuation(task) || previous.status !== "answered" && (autonomous || resumesInterruptedWork(task))));
    const journal: Journal = resume ? previous : { auftrag: task, status: "running", schritte: [] };
    const held = new Map<string, Previous>();
    // Only reconcile an interrupted task. A later, separate instruction may
    // deliberately repeat a command. Never trust a model-supplied call ID.
    if (resume && (journal.status !== "answered" || journal.schritte.some(step => step.interrupted))) {
      const linked = journal.schritte.flatMap(step => step.link ? [step.link.id] : []);
      if (linked.length) {
        const records = await client.query<{
          id: number; werkzeug: string; fingerabdruck: string; unterhaltung: number | null;
          status: string; ergebnis: string; execution_id:string|null; effect_key:string|null; observation:string|null;
          attempt_nonce:string; input_digest:string; target_digest:string; evidence:{checkpoint?:string;seal:string}|null;
        }>("SELECT id,werkzeug,fingerabdruck,unterhaltung,status,ergebnis,execution_id,effect_key,observation,attempt_nonce,input_digest,target_digest,evidence FROM lukas_aktionen WHERE id=ANY($1::int[])", [linked]);
        const byId = new Map(records.rows.map(row => [row.id, row]));
        for (const step of journal.schritte) {
          const link = step.link;
          if (!link) continue;
          step.interrupted = true;
          const row = byId.get(link.id);
          const intact=!row?.evidence?.checkpoint || row.status!=="erfolgreich" ||
            row.evidence.checkpoint===evidenceHash([row.execution_id,row.attempt_nonce,row.input_digest,
              row.target_digest,row.status,row.ergebnis,row.evidence.seal]);
          const matches = intact && row && (!link.execution || (link.execution===row.execution_id && link.effect===row.effect_key)) &&
            row.werkzeug === link.tool && row.fingerabdruck === link.fingerprint &&
            row.unterhaltung === link.conversation && (!scope.startsWith("conversation:") || scope === "conversation:" + link.conversation);
          const key = JSON.stringify([link.tool, link.fingerprint]);
          const mark=(state:Previous)=>{
            for(const k of [key,...(link.effect?[JSON.stringify(["effect",link.effect])]:[])])
              if(state==="uncertain" || !held.has(k))held.set(k,state);
          };
          const manual=matches && row.status==="geklaert" && row.observation==="done";
          if (matches && (row.status === "erfolgreich" || manual)) {
            step.status = "returned";
            step.ergebnis = manual ? "Operator confirmed completion. No new dispatch." : safeText(row.ergebnis,2000);
            mark("completed");
          } else if (matches && (row.status === "fehlgeschlagen" || (row.status === "geklaert" && row.observation==="absent"))) {
            step.status = "failed";
            step.ergebnis = safeText(row.ergebnis, 2000);
          } else {
            step.status = "uncertain";
            delete step.ergebnis;
            mark("uncertain");
          }
        }
      }
    }
    if(lease?.recover && journal.schritte.some(step=>["uncertain","started"].includes(step.status) && !isParallelRead(step.werkzeug)))
      throw Error("Verify the interrupted action before resuming.");
    const prior=lease?.recover ? new Set(journal.schritte.filter(step=>step.status==="returned").map(step=>JSON.stringify([step.werkzeug,step.eingabe]))) : undefined;
    const recovered = resume ? recoveryContext(journal) : "";
    if (autonomous && !isTaskContinuation(task)) journal.auftrag = task;
    // Calls that started before the connection died have an unknown outcome.
    for (const step of journal.schritte) if (step.status === "started") step.status = "uncertain";
    journal.status = "running";
    const save = async () => {
      if (connectionError) throw new Error(localizedCopy.saveWithDbWorkingJournalConnectionLostNo, { cause: connectionError });
      // Snapshot before queuing the SQL, so parallel finishes cannot overwrite
      // a later result with an older, mutable reference.
      const snapshot = JSON.stringify(journal.schritte);
      const conversationId = /^conversation:(\d+)$/.exec(scope)?.[1] ?? null;
      await client.query("INSERT INTO lukas_arbeitsfortschritt(scope,auftrag,status,schritte,updated_at,conversation_id) VALUES($1,$2,$3,$4::jsonb,now(),$5) " +
        "ON CONFLICT(scope) DO UPDATE SET auftrag=excluded.auftrag,status=excluded.status,schritte=excluded.schritte,conversation_id=excluded.conversation_id,updated_at=now()",
      [scope, protectWorkspaceText(journal.auftrag), journal.status, snapshot, conversationId]);
    };
    await save();
    const probe=async()=>{
      if(!lockHeld || connectionError) throw Error("Parent work lease lost.");
      await client.query("SELECT 1");
    };
    return await current.run({ scope, probe, journal, recovered, save, held, prior, turn: new Map() }, async () => {
      try {
        const result = await fn();
        if (journal.status === "running") journal.status = "answered";
        await save();
        return result;
      } catch (error) {
        journal.status = "interrupted";
        await save().catch(() => logger.warn("Working journal not updatable after interruption"));
        throw error;
      }
    });
  } finally {
    const release=lockHeld;
    lockHeld=false;
    if (release) await client.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", ["lukas-work:" + scope]).catch(() => {});
    await client.end().catch(() => {});
  }
}
