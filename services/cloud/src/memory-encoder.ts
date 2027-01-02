// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import type pg from "pg";
import { logger } from "@workspace/lukas-core/logger";
import { contextIndex } from "@workspace/lukas-core/agent/context-space";
import { styleKeys } from "./conversation-style";
import { inTransaction } from "./db";
import { SECRET } from "./memory-input";
import { modalCompute, modalConfigured } from "./modal";

export type Encode = (texts: string[]) => Promise<string[] | undefined>;
const installed = existsSync("/opt/recall/encoder.py");
type Request = { texts: string[]; resolve: (value?: string[]) => void; expires: number };
const queue: Request[] = [];
let worker: ChildProcessWithoutNullStreams | undefined, current: Request | undefined;
let idle: ReturnType<typeof setTimeout> | undefined, timer: ReturnType<typeof setTimeout> | undefined, retryAt = 0, ready = false;

// Only one inference at a time per replica. On overload or a cold start, chat can use the word index.
function pump() {
  if (current) return;
  while (queue.length && queue[0].expires < Date.now()) queue.shift()!.resolve();
  clearTimeout(idle);
  if (!queue.length) {
    if (worker) idle = setTimeout(stopEncoder, 180_000);
    return;
  }
  if (!worker) {
    const child = worker = spawn("/opt/recall/bin/python", ["-I", "/opt/recall/encoder.py"], {
      env: { TOKENIZERS_PARALLELISM: "false", OPENBLAS_NUM_THREADS: "1", OMP_NUM_THREADS: "1" },
    });
    const fail = () => {
      if (worker !== child) return;
      clearTimeout(timer);
      worker = undefined;
      ready = false;
      retryAt = Date.now() + 60_000;
      child.kill("SIGKILL");
      current?.resolve();
      current = undefined;
      for (const request of queue.splice(0)) request.resolve();
      logger.warn("Local memory encoder unavailable; using word search");
    };
    child.stderr.resume(); // Never log a traceback containing personal text.
    child.once("error", fail);
    child.once("exit", fail);
    child.stdin.on("error", fail);
    child.stdout.on("error", fail);
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (worker !== child || !current) return;
      let bits: unknown;
      try { bits = JSON.parse(line); } catch { return fail(); }
      if (!Array.isArray(bits) || bits.length !== current.texts.length ||
        !bits.every((one) => typeof one === "string" && /^[01]{384}$/.test(one))) return fail();
      clearTimeout(timer);
      ready = true;
      current.resolve(bits);
      current = undefined;
      pump();
    });
  }
  current = queue.shift()!;
  const child = worker;
  timer = setTimeout(() => child.kill("SIGKILL"), ready ? 4_000 : 15_000);
  child.stdin.write(JSON.stringify(current.texts) + "\n");
}

export const localEncode: Encode = async (texts) => {
  if (!installed || Date.now() < retryAt || !texts.length || texts.length > 8 || queue.length >= 16) return;
  return new Promise<string[] | undefined>((resolve) => {
    queue.push({ texts, resolve, expires: Date.now() + 300 });
    pump();
  });
};

export function stopEncoder() {
  clearTimeout(idle);
  clearTimeout(timer);
  ready = false;
  const old = worker;
  worker = undefined;
  old?.kill();
  current?.resolve();
  current = undefined;
  for (const request of queue.splice(0)) request.resolve();
}

type Pending = { id: string; text: string; account_id: string };
type IndexWork = { more: boolean; token?: never; batch?: never } |
  { more: boolean; token: string; batch: Pending[] };

// Keep query vectors on the local encoder. Only offline batches may leave the service, through
// the same version of MiniLM, after per-owner authorization and a shared credit reservation.
async function encodeBatch(pool: pg.Pool, batch: Pending[], encode: Encode, signal?: AbortSignal) {
  const texts = batch.map(row => row.text);
  if (encode === localEncode && modalConfigured("embed") && texts.every(text =>
    text.length > 0 && text.length <= 8_000 && !SECRET.test(text))) {
    const deadline = AbortSignal.timeout(60_000);
    const remote = await modalCompute(pool, {
      account: batch[0].account_id, operation: "embed", input: { texts },
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    }).catch(() => undefined);
    if (remote && !deadline.aborted && Array.isArray(remote.bits) && remote.bits.length === texts.length &&
        remote.bits.every(bits => typeof bits === "string" && /^[01]{384}$/.test(bits))) return remote.bits;
  }
  return signal?.aborted ? undefined : encode(texts);
}

// Claim exactly one account per batch across replicas. The claim outlives the short transaction,
// never a connection. Deletion, edits and transfers win over late results, as does a new worker.
export async function indexMemories(pool: pg.Pool, encode: Encode = localEncode, signal?: AbortSignal): Promise<boolean> {
  const work = await inTransaction<IndexWork>(pool, async (db) => {
    if (!(await db.query("SELECT pg_try_advisory_xact_lock(726513923) AS acquired")).rows[0].acquired) return { more: false };
    const pending = await db.query<Pending>("SELECT id,account_id,text FROM facts WHERE style_keys IS NULL OR context_space IS NULL ORDER BY id LIMIT 256");
    const more = pending.rows.length === 256;
    if (pending.rows.length) {
      const styles = pending.rows.map(row => {
        const { contextSpace, goalRefs } = contextIndex(row.text);
        return { ...row, keys: contextSpace === "personal" ? styleKeys(row.text) : [], space: contextSpace, goals: goalRefs };
      });
      await db.query(`UPDATE facts f SET style_keys=p.keys, context_space=p.space, goal_refs=p.goals
        FROM jsonb_to_recordset($1::jsonb) p(id bigint, account_id uuid, text text, keys text[], space text, goals integer[])
        WHERE f.id=p.id AND f.account_id=p.account_id AND f.text=p.text AND (f.style_keys IS NULL OR f.context_space IS NULL)`, [JSON.stringify(styles)]);
    }
    // Without a local query encoder, indexing remote vectors would spend credits for no benefit.
    const ready = encode !== localEncode || (installed && Date.now() >= retryAt && !queue.length);
    if (!ready || signal?.aborted) return { more };
    const batch = (await db.query<Pending>(`SELECT id,account_id,text FROM facts
      WHERE memory_bits IS NULL AND account_id=(SELECT account_id FROM facts WHERE memory_bits IS NULL ORDER BY id LIMIT 1)
      ORDER BY id LIMIT 8`)).rows;
    if (!batch.length) return { more };
    const token = randomUUID();
    const lease = await db.query(`INSERT INTO memory_encoder_lease(singleton,token,expires_at)
      VALUES(true,$1,clock_timestamp()+interval '2 minutes') ON CONFLICT(singleton) DO UPDATE
      SET token=excluded.token,expires_at=excluded.expires_at WHERE memory_encoder_lease.expires_at<=clock_timestamp()`, [token]);
    return lease.rowCount ? { more, token, batch } : { more };
  });
  if (!work.batch) return work.more;
  try {
    if (signal?.aborted) return work.more;
    const bits = await encodeBatch(pool, work.batch, encode, signal);
    if (!bits || signal?.aborted) return work.more;
    await pool.query(`UPDATE facts f SET memory_bits=p.bits::bit(384)
      FROM jsonb_to_recordset($1::jsonb) p(id bigint, account_id uuid, text text, bits text)
      WHERE f.id=p.id AND f.account_id=p.account_id AND f.text=p.text AND f.memory_bits IS NULL
      AND EXISTS(SELECT FROM memory_encoder_lease WHERE token=$2 AND expires_at>clock_timestamp() FOR UPDATE)`,
    [JSON.stringify(work.batch.map((row, i) => ({ ...row, bits: bits[i] }))), work.token]);
    return true; // Another owner may have queued data even if this batch had just one fact.
  } finally {
    await pool.query("DELETE FROM memory_encoder_lease WHERE token=$1", [work.token]);
  }
}

export function startIndexing(pool: pg.Pool) {
  let stopped = false, wake: ReturnType<typeof setTimeout>;
  const stop = new AbortController();
  const tick = async () => {
    const more = await indexMemories(pool, localEncode, stop.signal).catch(() => {
      logger.warn("Memory indexing deferred");
      return false;
    });
    if (stopped) stopEncoder();
    else wake = setTimeout(tick, more ? 400 : 10_000);
  };
  wake = setTimeout(tick, 1_000);
  return () => { stopped = true; stop.abort(); clearTimeout(wake); stopEncoder(); };
}
