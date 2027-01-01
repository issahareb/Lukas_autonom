// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import type pg from "pg";
import { logger } from "@workspace/lukas-core/logger";
import { contextIndex } from "@workspace/lukas-core/agent/context-space";
import { styleKeys } from "./conversation-style";
import { inTransaction } from "./db";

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

// Reads do not lock facts during inference. An edit, transfer or delete wins over a late result.
// The advisory lock is shared by all service replicas; loss of the transaction needs no lease repair.
export async function indexMemories(pool: pg.Pool, encode: Encode = localEncode): Promise<boolean> {
  return inTransaction(pool, async (db) => {
    if (!(await db.query("SELECT pg_try_advisory_xact_lock(726513923) AS acquired")).rows[0].acquired) return false;
    const pending = await db.query<Pending>("SELECT id,account_id,text FROM facts WHERE style_keys IS NULL OR context_space IS NULL ORDER BY id LIMIT 256");
    const more = pending.rows.length === 256;
    // Finish slow inference before acquiring any row locks. A concurrent deletion
    // must be free to commit, even if the encoder itself waits for that deletion.
    const ready = encode !== localEncode || (installed && Date.now() >= retryAt && !queue.length);
    const batch = ready ? (await db.query<Pending>("SELECT id,account_id,text FROM facts WHERE memory_bits IS NULL ORDER BY id LIMIT 8")).rows : [];
    const bits = batch.length ? await encode(batch.map((row) => row.text)) : undefined;
    if (pending.rows.length) {
      const styles = pending.rows.map(row => {
        const { contextSpace, goalRefs } = contextIndex(row.text);
        return { ...row, keys: contextSpace === "personal" ? styleKeys(row.text) : [], space: contextSpace, goals: goalRefs };
      });
      await db.query(`UPDATE facts f SET style_keys=p.keys, context_space=p.space, goal_refs=p.goals
        FROM jsonb_to_recordset($1::jsonb) p(id bigint, account_id uuid, text text, keys text[], space text, goals integer[])
        WHERE f.id=p.id AND f.account_id=p.account_id AND f.text=p.text AND (f.style_keys IS NULL OR f.context_space IS NULL)`, [JSON.stringify(styles)]);
    }
    if (!bits) return more;
    await db.query(`UPDATE facts f SET memory_bits=p.bits::bit(384)
      FROM jsonb_to_recordset($1::jsonb) p(id bigint, account_id uuid, text text, bits text)
      WHERE f.id=p.id AND f.account_id=p.account_id AND f.text=p.text AND f.memory_bits IS NULL`,
    [JSON.stringify(batch.map((row, i) => ({ ...row, bits: bits[i] })))]);
    return more || batch.length === 8;
  });
}

export function startIndexing(pool: pg.Pool) {
  let stopped = false, wake: ReturnType<typeof setTimeout>;
  const tick = async () => {
    const more = await indexMemories(pool).catch(() => {
      logger.warn("Memory indexing deferred");
      return false;
    });
    if (stopped) stopEncoder();
    else wake = setTimeout(tick, more ? 400 : 10_000);
  };
  wake = setTimeout(tick, 1_000);
  return () => { stopped = true; clearTimeout(wake); stopEncoder(); };
}
