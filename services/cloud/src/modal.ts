// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { Config } from "./config";
import { inTransaction, type Db } from "./db";
import { allowed } from "./permission";
import { planOf } from "./plans";
import { modalities, modalBound, modalRoom, modalSettings, type ModalOperation, type ModalTask } from "./modal-budget";

const revision = "modal-eu-v1";
const configs = new WeakMap<pg.Pool, Config>();
export function configureModal(pool: pg.Pool, config: Config) { configs.set(pool, config); }
export function modalConfigured(operation: ModalTask) {
  return modalities.includes(operation) && !!modalSettings();
}

// This is an optional processor. General AI consent alone cannot activate it.
// A different deployment source requires a fresh decision for each feature.
async function eligible(db: Db, account: string, config: Config, operation?: ModalTask) {
  if (!(await db.query(`SELECT FROM accounts a WHERE a.id=$1 AND a.stopped_at IS NULL
    AND a.guest_left IS NULL AND NOT EXISTS(SELECT FROM own_keys WHERE account_id=a.id)`, [account])).rowCount) return false;
  if (!await allowed(db, config, account)) return false;
  const { plan } = await planOf(db, account, config.grants);
  return operation !== "background" || plan.jobs > 0;
}

async function current(db: Db, account: string, source: string) {
  const { rows: [row] } = await db.query<{ enabled: ModalTask[] }>(
    "SELECT enabled FROM modal_permissions WHERE account_id=$1 AND revision=$2",
    [account, revision + ":" + source]);
  return row?.enabled ?? [];
}

export async function modalPermission(pool: pg.Pool, account: string) {
  const settings = modalSettings(), config = configs.get(pool);
  if (!settings || !config) return;
  const enabled = await current(pool, account, settings.source);
  const left = (await modalRoom(pool, settings.source))?.left ?? 0;
  const ok = left > 0 && await eligible(pool, account, config);
  const jobs = ok && (await planOf(pool, account, config.grants)).plan.jobs > 0;
  const available = ok ? modalities.filter(op => left >= modalBound(op) && (jobs || op !== "background")) : [];
  return { revision, available, enabled };
}

export async function changeModalPermission(pool: pg.Pool, account: string, body: {
  operation?: unknown; enabled?: unknown; revision?: unknown;
}) {
  const { operation, enabled } = body;
  if (typeof operation !== "string" || !modalities.some(op => op === operation) ||
      typeof enabled !== "boolean" || body.revision !== revision) return false;
  const settings = modalSettings(), config = configs.get(pool);
  if (!enabled) {
    await pool.query(`UPDATE modal_permissions SET enabled=array_remove(enabled,$2),changed_at=clock_timestamp()
      WHERE account_id=$1`, [account, operation]);
    return true;
  }
  if (!settings || !config) return false;
  return inTransaction(pool, async db => {
    await db.query("SELECT FROM accounts WHERE id=$1 FOR UPDATE", [account]);
    if (!await eligible(db, account, config, operation as ModalTask)) return false;
    await db.query(`INSERT INTO modal_permissions(account_id,revision,enabled)
      VALUES($1,$2,ARRAY[$3::text]) ON CONFLICT(account_id) DO UPDATE SET
      enabled=CASE WHEN modal_permissions.revision<>excluded.revision THEN excluded.enabled
        ELSE array_append(array_remove(modal_permissions.enabled,$3),$3) END,
      revision=excluded.revision,changed_at=clock_timestamp()`, [account, revision + ":" + settings.source, operation]);
    return true;
  });
}

async function authorized(db: Db, account: string, config: Config, source: string, operation: ModalOperation) {
  if (operation === "benchmark") {
    return !config.store && config.owners.size > 0 && !!(await db.query(
      `SELECT FROM accounts a JOIN identities i ON a.id=i.account_id
       WHERE a.id=$1 AND a.stopped_at IS NULL AND i.provider='email' AND i.subject=ANY($2::text[])`,
      [account, [...config.owners]])).rowCount;
  }
  return (await current(db, account, source)).includes(operation) && await eligible(db, account, config, operation);
}

export async function modalAllowed(pool: pg.Pool, account: string, operation: ModalTask) {
  const settings = modalSettings(), config = configs.get(pool);
  if (!settings || !config || !modalities.includes(operation)) return false;
  try {
    return await authorized(pool, account, config, settings.source, operation)
      && ((await modalRoom(pool, settings.source))?.left ?? 0) >= modalBound(operation);
  } catch { return false; }
}

type Request = { account: string; signal?: AbortSignal; requestId?: string } & (
  | { operation: "embed"; input: { texts: string[] } }
  | { operation: "background"; input: { instruction: string; text: string } }
  | { operation: "whisper" | "ocr"; input: { mime: string; data: string } }
  | { operation: "benchmark"; input: Record<string, never>; requestId: string }
);
type Score = { model: string; correct: number; total: number; elapsedMs: number };
type Benchmark = Score & { comparison: Score };

function score(value: unknown, expected: string): Score | undefined {
  if (!value || typeof value !== "object") return;
  const { model, correct, total, elapsedMs } = value as Score;
  if (model === expected && total === 7 && Number.isInteger(correct) && correct >= 0 &&
      correct <= total && Number.isInteger(elapsedMs) && elapsedMs > 0 && elapsedMs <= 100_000)
    return { model, correct, total, elapsedMs };
  return;
}
type Result = Benchmark | { bits: string[] } | { text: string };

function payload(job: Request) {
  const bounded = (value: string, max: number) => value.length <= max && !!value.trim();
  const operation = job.operation;
  switch (job.operation) {
    case "background": {
      const { instruction, text } = job.input;
      if (bounded(instruction, 1000) && bounded(text, 8000) && !(instruction + text).includes("<|"))
        return { label: "text", operation, input: { instruction, text } };
      break;
    }
    case "benchmark": return { label: "text", operation, input: {} };
    case "embed": {
      const { texts } = job.input;
      if (texts.length && texts.length <= 8 && texts.every(text => bounded(text, 8000)))
        return { label: "embed", operation, input: { texts } };
      break;
    }
    case "ocr":
    case "whisper": {
      const { data, mime } = job.input;
      const types = job.operation === "ocr" ? ["image/jpeg","image/png","application/pdf"]
        : ["audio/wav","audio/x-wav","audio/mpeg","audio/mp4","audio/x-m4a","audio/webm"];
      if (types.includes(mime) && data.length && data.length <= 1_866_668 &&
          Buffer.byteLength(data, "base64") <= 1_400_000 && /^[A-Za-z0-9+/]+=*$/.test(data))
        return { label: "media", operation, input: { data, mime } };
    }
  }
  return;
}

async function readResult(response: Response, job: Request): Promise<Result | undefined> {
  if (!response.ok || !response.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    await response.body?.cancel();
    return;
  }
  const reader = response.body?.getReader();
  if (!reader) return;
  const parts: Buffer[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 128_000) { await reader.cancel(); return; }
    parts.push(Buffer.from(value));
  }
  const parsed = JSON.parse(Buffer.concat(parts).toString("utf8"));
  if (!parsed || typeof parsed !== "object") return;
  if (job.operation === "embed") {
    const { bits } = parsed;
    if (Array.isArray(bits) && bits.length === job.input.texts.length &&
        bits.every(value => typeof value === "string" && /^[01]{384}$/.test(value))) return { bits };
  } else if (job.operation === "benchmark") {
    const primary = score(parsed, "Qwen/Qwen2.5-1.5B-Instruct");
    const comparison = score(parsed.comparison, "Qwen/Qwen2.5-0.5B-Instruct");
    if (primary && comparison) return { ...primary, comparison };
  } else if (typeof parsed.text === "string" && parsed.text.trim() &&
      parsed.text.length <= (job.operation === "background" ? 4000 : 16000) && !parsed.text.includes("\0")) {
    return { text: parsed.text.trim() };
  }
  return;
}

export function modalCompute(pool: pg.Pool, job: Request & { operation: "embed" }): Promise<{ bits: string[] } | undefined>;
export function modalCompute(pool: pg.Pool, job: Request & { operation: "benchmark" }): Promise<Benchmark | undefined>;
export function modalCompute(pool: pg.Pool, job: Request & { operation: "background" | "whisper" | "ocr" }): Promise<{ text: string } | undefined>;
export async function modalCompute(pool: pg.Pool, job: Request): Promise<Result | undefined> {
  const settings = modalSettings(), config = configs.get(pool);
  if (!settings || !config || job.signal?.aborted) return;
  const { source, key, secret } = settings;
  const id = job.requestId ?? randomUUID();
  let reserved = false, result: Result | undefined;
  try {
    const request = payload(job);
    if (!request) return;
    const { operation, input, label } = request;
    // Never transmit identifiers, previous messages, model keys or billing details.
    const body = JSON.stringify({ operation, input });
    if (Buffer.byteLength(body) > 1_950_000) return;
    const bound = modalBound(operation);
    reserved = await inTransaction(pool, async db => {
      const room = await modalRoom(db, source, async () =>
        !job.signal?.aborted && await authorized(db, job.account, config, source, operation));
      if (!room || room.left < bound || job.signal?.aborted) return false;
      // All five operations share the same lock, ledger and cycle. Commit the
      // receipt BEFORE leaving the database. A replay grants no second send.
      return !!(await db.query(`INSERT INTO modal_receipts(id,cycle,account_id,operation,bound_micros)
        SELECT $1,c.starts,$3,$4,$5 FROM modal_cycles c
        WHERE c.starts=$2 AND c.source=$6 AND c.revoked_at IS NULL AND c.exhausted_at IS NULL
          AND clock_timestamp()>=c.starts AND clock_timestamp()<c.ends-interval '4 minutes'
        FOR SHARE OF c ON CONFLICT(id) DO NOTHING`, [id, room.starts, job.account, operation, bound, source])).rowCount;
    });
    if (!reserved || job.signal?.aborted) return;
    const timeout = AbortSignal.timeout(operation === "embed" ? 35_000 : 135_000);
    const signal = job.signal ? AbortSignal.any([job.signal, timeout]) : timeout;
    const response = await fetch("https://" + source + "--lukas-" + label + ".modal.run", {
      method: "POST", redirect: "error", signal, body,
      headers: { "content-type": "application/json", "Modal-Key": key, "Modal-Secret": secret },
    });
    // External use or image builds may consume credits earlier. Never ask
    // Modal for paid capacity. Close only the original cycle on a late 402.
    if (response.status === 402) {
      await response.body?.cancel().catch(() => undefined);
      await pool.query(`UPDATE modal_cycles SET exhausted_at=clock_timestamp()
        WHERE starts=(SELECT cycle FROM modal_receipts WHERE id=$1) AND exhausted_at IS NULL`, [id]);
      return;
    }
    const output = await readResult(response, job);
    if (!signal.aborted) result = output;
    return result;
  } catch {
    // No automatic retry, remote error body, exception details, or paid route.
    return;
  } finally {
    if (reserved) {
      // Only status changes. Missing acknowledgements stay bound even after
      // account deletion. A failed final write is still a full reservation.
      const scores = result && "comparison" in result ? JSON.stringify(result) : null;
      await pool.query(`UPDATE modal_receipts SET state=$2,finished_at=clock_timestamp(),scores=$3::jsonb
        WHERE id=$1 AND state='pending'`, [id, result ? "completed" : "unknown", scores]).catch(() => undefined);
    }
  }
}
