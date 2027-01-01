// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { traceTurn } from "../model/turn-replay.ts";
import { withHiddenOutput, type TokenReceipt as Usage } from "../model/usage";
import { withResultStore as withResultStorage } from "../model/result-store";
import { AsyncLocalStorage } from "node:async_hooks";
import { inSpendScope } from "./spend-policy";
import { createHash, randomUUID } from "node:crypto";
import type { HoldReceipt } from "./hold-receipt.ts";
import { safeRequestId } from "./reconcile.ts";
import { trackUsageWrite } from "./source";
import { logger } from "../logger";
import { hasUsageTables } from "../hooks";
import { MEASUREMENT_VERSION, measurementRevision, typeOfTask, checkCaseStudy, type CaseStudy } from "./methodology";

type Job = { id: string; rootId: string; parentId: string | null; quelle: string; conversationId?: number; status: string; gestartetAt: Date; beendetAt?: Date; messung: { version: number; revision: string | null; aufgabenart: string; meter?: { attempts: number; children: number; searches: number; compactResults: number }; promptHash?: string; fallstudie?: CaseStudy } };
const jobValue = new AsyncLocalStorage<Job>();
type ToolSchema = { schemaZeichen: number; schemaBytes: number; werkzeuge: number; schemaFormat: "openai-responses" };
type Evidence = Partial<HoldReceipt> & { search?: { count: number; feeMicros: number; estimatedMicros: number }; version: number; revision: string | null; profil?: string; requestId?: string; responseId?: string; gemeldetesModell?: string; usage?: Record<string, unknown>; nurBeleg?: boolean };
type RequestFrame = { model: string; effort: string | null };
export type MeasuredAttempt = {
  unbilled?: boolean; attemptId: string; phase: string; model: string; status: "ok" | "error";
  input: number | null; output: number | null; cacheRead: number | null; cacheWrite: number | null;
  costUsd: number | null; reportedModel: string | null; requestId?: string; responseId?: string;
  durationMs: number; frame?: RequestFrame;
};
// An opt-in, per-async-chain tap for offline adapters. Never expose prompts, addresses,
// request headers or raw provider objects. Metering and persistence remain independent.
const observations = new AsyncLocalStorage<(record: MeasuredAttempt) => void>();
export function withAttemptObserver<T>(observe: (record: MeasuredAttempt) => void, run: () => Promise<T>): Promise<T> {
  return observations.run(observe, run);
}
type Measurement = { usage?: Usage; schema?: ToolSchema; nachweis?: Evidence; frame?: RequestFrame; httpStatus?: number };
/** What a request is known to have cost, reported once after it ended. */
export type AttemptOutcome = { usage?: Usage; reportedUsd?: number; searchFeeMicros?: number; status?: number; failed: boolean; unreached: boolean };
// These failures happen before a request reaches a provider.
const UNREACHED = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"]);
function neverSent(error: unknown): boolean {
  for (let e = error as { code?: unknown; cause?: unknown } | undefined, depth = 0; e && depth < 5; e = e.cause as typeof e, depth++)
    if (typeof e.code === "string" && UNREACHED.has(e.code)) return true;
  return false;
}
const call = new AsyncLocalStorage<Measurement>();
export function observeRequestFrame(model: string, effort: unknown) {
  if (!observations.getStore()) return;
  const c = call.getStore();
  if (c) c.frame = { model, effort: typeof effort === "string" ? effort : null };
}

function save(job: Promise<unknown>) {
  trackUsageWrite(job.catch(() => logger.warn("Order measurement not stored")));
}
async function writeJob(a: Job) {
  if (!hasUsageTables()) return;
  const { db, usageJobs } = await import("@workspace/db");
  await db.insert(usageJobs).values(a).onConflictDoUpdate({ target: usageJobs.id,
    set: { status: a.status, beendetAt: a.beendetAt ?? null, messung: a.messung } });
}

export async function withUsageJob<T>(source: string, conversationId: number | undefined, fn: () => Promise<T>): Promise<T> {
  const inherited = jobValue.getStore();
  const parent = inherited?.beendetAt ? undefined : inherited; const id = randomUUID();
  if (parent?.messung.meter) parent.messung.meter.children++;
  const a: Job = { id, rootId: parent?.rootId ?? id, parentId: parent?.id ?? null, quelle: source,
    conversationId, status: "laeuft", gestartetAt: new Date(),
    messung: { version: MEASUREMENT_VERSION, revision: measurementRevision(), aufgabenart: "unbekannt", meter: { attempts: 0, children: 0, searches: 0, compactResults: 0 }, ...(parent?.messung.fallstudie ? { fallstudie: parent.messung.fallstudie } : {}) } };
  // Serialize start/end writes: a late start write must never overwrite completion.
  const start = writeJob({ ...a }).catch(() => logger.warn("Order start not stored"));
  save(start);
  return inSpendScope(source, () => jobValue.run(a, async () => {
    try { const result = await withResultStorage(fn); if (a.status === "laeuft") a.status = "antwort"; return result; }
    catch (err) { a.status = err instanceof Error && err.name === "AbortError" ? "abgebrochen" : "fehler"; throw err; }
    finally { a.beendetAt = new Date(); save(start.then(() => writeJob({ ...a }))); }
  }));
}

/** Count completed searches, never the query or the connector name. */
export function recordToolSearch(compact: boolean): void {
  const job = jobValue.getStore();
  if (!job || job.beendetAt || !job.messung.meter) return;
  job.messung.meter.searches++;
  if (compact) job.messung.meter.compactResults++;
}

export function currentJobId(): string | undefined { return jobValue.getStore()?.rootId; }
export function markJob(text: string, caseStudy?: unknown, profileValue?: string): void {
  const a = jobValue.getStore(); if (!a) return;
  a.messung.aufgabenart = typeOfTask(text, profileValue);
  a.messung.promptHash = createHash("sha256").update(text).digest("hex");
  const fall = checkCaseStudy(caseStudy); if (fall) a.messung.fallstudie = fall;
}
export function recordProviderReceipt(input: Pick<Evidence,"search"|"requestId"|"responseId"|"gemeldetesModell"|"usage">): void {
  const c = call.getStore();
  if (!c) return;
  const clean = { ...input };
  if ("requestId" in clean) clean.requestId = safeRequestId(clean.requestId);
  if ("responseId" in clean) clean.responseId = safeRequestId(clean.responseId);
  c.nachweis = { version: MEASUREMENT_VERSION, revision: measurementRevision(), ...c.nachweis, ...clean };
}
/** HTTP status of the latest response, for adapters that throw plain errors. */
export function recordHttpStatus(status: number): void { const c = call.getStore(); if (c) c.httpStatus = status; }
export function hasCallMeasurement(): boolean { return Boolean(call.getStore()); }
export function bookSingleReceipt(model: string, provider: string, source: string, usage: Usage, receipt?: Record<string, unknown>): void {
  // Legacy direct widget calls: receipt-level attribution, explicitly not full attempt coverage.
  const id = randomUUID(); const started = new Date();
  save(import("@workspace/db").then(async ({ db, usageJobs, usageCalls }) => {
    await db.transaction(async tx => {
      await tx.insert(usageJobs).values({ id, rootId: id, quelle: source, status: "antwort", gestartetAt: started, beendetAt: started,
        messung: { version: MEASUREMENT_VERSION, revision: measurementRevision(), aufgabenart: "unbekannt" } });
      await tx.insert(usageCalls).values({ id: randomUUID(), auftragId: id, rootId: id, model, provider, quelle: source,
        phase: "direktbeleg", status: "ok", ...usage, dauerMs: 0, gestartetAt: started,
        kontext: { systemZeichen: 0, verlaufZeichen: 0, ergebnisZeichen: 0, schemaZeichen: 0, werkzeuge: 0 },
        nachweis: { version: MEASUREMENT_VERSION, revision: measurementRevision(), usage: receipt, nurBeleg: true } });
    });
  }));
}
export function hasActiveJob(): boolean { const a = jobValue.getStore(); return Boolean(a && !a.beendetAt); }
export function withoutJobContext<T>(fn: () => T): T { return jobValue.exit(fn); }

export function jobStatus(status: string) { const a = jobValue.getStore(); if (a) a.status = status; }
export function recordCallUsage(usage: Usage) { const c = call.getStore(); if (c) c.usage = usage; }
/** Capture after provider serialization, without persisting schema contents. */
export function recordToolSchema(tools: unknown[]): void {
  const c = call.getStore(); if (!c) return;
  const json = tools.length ? JSON.stringify(tools) : "";
  c.schema = { schemaZeichen: json.length, schemaBytes: Buffer.byteLength(json), werkzeuge: tools.length, schemaFormat: "openai-responses" };
}

type TextCounts = { inputTextChars: number; compactedTextChars: number; windowTextChars: number };
export async function measureModelCall<T>(input: { attemptId?: string; route: { model: string; provider: string; profile?: string }; quelle?: string; messages: any[]; tools?: any[]; hold?: HoldReceipt; textCounts?: TextCounts; settle?: (outcome: AttemptOutcome) => Promise<void> }, phase: string, fn: () => Promise<T>): Promise<T> {
  const a = jobValue.getStore();
  if (!a || a.beendetAt) return withUsageJob(input.quelle ?? "sonstige", undefined, () => measureModelCall(input, phase, fn));
  if (a.messung.meter) a.messung.meter.attempts++;
  const attemptId = input.attemptId ?? randomUUID();
  const c: Measurement = { nachweis: { version: MEASUREMENT_VERSION, revision: measurementRevision(), profil: input.route.profile, ...input.hold } }; const started = new Date(); let status = "ok"; let failure: unknown;
  const length = (v: unknown) => typeof v === "string" ? v.length : JSON.stringify(v ?? "").length;
  const sum = (role: string) => input.messages.filter(m => m.role === role).reduce((n, m) => n + length(m.content) + (m.tool_calls ? length(m.tool_calls) : 0), 0);
  const context = { systemZeichen: sum("system") + sum("developer"), verlaufZeichen: sum("user") + sum("assistant"), ergebnisZeichen: sum("tool"), schemaZeichen: JSON.stringify(input.tools ?? []).length, werkzeuge: input.tools?.length ?? 0 };
  traceTurn("request",{attemptId,phase,model:input.route.model,provider:input.route.provider,
    messages:input.messages, tools:input.tools});
  try { return await call.run(c, fn); }
  catch (err) { status = "fehler"; failure = err; throw err; }
  finally {
    // Adapters may report the receipt separately from the token buckets.
    if (c.usage) c.usage = withHiddenOutput(c.usage, c.nachweis?.usage?.total_tokens);
    if (input.settle) {
      const cost = c.nachweis?.usage?.cost, sdkStatus = (failure as { status?: unknown } | undefined)?.status;
      // Book before the caller continues, so that the next request sees the real
      // remainder. A failed booking keeps the higher hold.
      await input.settle({
        usage: c.usage, failed: status !== "ok", unreached: neverSent(failure),
        ...(typeof cost === "number" ? { reportedUsd: cost } : {}),
        ...(c.nachweis?.search ? { searchFeeMicros: c.nachweis.search.feeMicros } : {}),
        status: c.httpStatus ?? (typeof sdkStatus === "number" ? sdkStatus : undefined),
      }).catch(() => logger.warn("Model cost not settled, the hold stays"));
    }
    const row = { id: attemptId, auftragId: a.id, rootId: a.rootId, model: input.route.model, provider: input.route.provider,
      quelle: input.quelle ?? a.quelle, phase, status, eingabe: c.usage?.eingabe ?? null, ausgabe: c.usage?.ausgabe ?? null,
      cacheLesen: c.usage?.cacheLesen ?? null, cacheSchreiben: c.usage?.cacheSchreiben ?? null,
      kontext: { ...context, ...input.textCounts, ...c.schema }, dauerMs: Date.now() - started.getTime(), gestartetAt: started, nachweis: c.nachweis };
    traceTurn("usage",{attemptId,status,input:row.eingabe,output:row.ausgabe,cacheRead:row.cacheLesen,
      cacheWrite:row.cacheSchreiben,durationMs:row.dauerMs,reportedUsd:c.nachweis?.usage?.cost ?? null,
      searchFeeMicros:c.nachweis?.search?.feeMicros ?? null,context:row.kontext});
    if (hasUsageTables()) save(import("@workspace/db").then(async ({ db, usageCalls }) => { await db.insert(usageCalls).values(row); }));
    const observe = observations.getStore();
    if (observe) {
      const reported = c.nachweis?.usage?.cost;
      const amount = c.nachweis?.search && !(typeof reported === "number" && reported > 0)
        ? c.nachweis.search.estimatedMicros / 1e6 : reported;
      try {
        const http=c.httpStatus ?? (failure as {status?:number}|undefined)?.status;
        observe({
          ...(status!=="ok" && !c.usage && (neverSent(failure) || [400,401,403,404,429].includes(http??0))
            ? {unbilled:true} : {}),
          attemptId, phase, model: row.provider + ":" + row.model, status: status === "ok" ? "ok" : "error",
          input: row.eingabe, output: row.ausgabe, cacheRead: row.cacheLesen, cacheWrite: row.cacheSchreiben,
          costUsd: typeof amount === "number" && Number.isFinite(amount) && amount >= 0 ? amount : null,
          requestId: c.nachweis?.requestId, responseId: c.nachweis?.responseId,
          reportedModel: c.nachweis?.gemeldetesModell ?? null, durationMs: row.dauerMs, frame: c.frame,
        });
      } catch {
        // A post-call telemetry error must never make the caller repeat a billable request.
        logger.warn("Model receipt observer failed");
      }
    }
  }
}

// Preserve the existing module API for consumers.
export { withUsageJob as mitVerbrauchsAuftrag };
export { currentJobId as aktuellerAuftragId };
export { markJob as markiereAuftrag };
export { recordProviderReceipt as merkeProviderBeleg };
export { hasCallMeasurement as hatAufrufMessung };
export { bookSingleReceipt as bucheEinzelBeleg };
export { hasActiveJob as hatAktivenAuftrag };
export { withoutJobContext as ohneAuftragsKontext };
export { jobStatus as auftragsStatus };
export { recordCallUsage as merkeAufrufUsage };
export { recordToolSchema as merkeToolSchema };
export { measureModelCall as messeModellAufruf };
