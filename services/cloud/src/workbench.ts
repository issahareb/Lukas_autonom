// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type pg from "pg";
import { Declined } from "./chat";
import { offline, quote, type Computers } from "./computer";
import type { Config } from "./config";
import { inTransaction } from "./db";
import { Halted, hold } from "./plans";
import { computerReservation } from "./computer";

const seconds = 30, output = 32_768;
const commands = new Map([["python", "python3 -"], ["javascript", "node -"], ["files", "ls -la"]]);

// A single plain file in the work directory. No path traversal or overwrite.
// Handle the filename as data on stdin. Refuse links, devices, pipes and binaries.
const transfer = [
  "import json,sys,os,stat",
  "job=json.load(sys.stdin)",
  "if job['kind']=='save':",
  " with open(job['name'],'xb') as f: f.write(job['text'].encode('utf-8'))",
  "else:",
  " fd=os.open(job['name'],os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)",
  " if not stat.S_ISREG(os.fstat(fd).st_mode): sys.exit(2)",
  " with os.fdopen(fd,'rb') as f: data=f.read(65537)",
  " if len(data)>65536 or 0 in data: sys.exit(2)",
  " sys.stdout.write(data.decode('utf-8'))",
].join("\n");
for (const kind of ["save","read"]) commands.set(kind, "python3 -I -c " + quote(transfer));

/** Same account disk, isolated environment and budget as computer_run. No model,
 * account selector, command line, URL, directory or caller-supplied environment. */
export async function runInWorkspace(pool: pg.Pool, config: Config, machines: Computers | undefined,
  account: string, body: Record<string, unknown> | undefined, cancel: AbortController) {
  if (!config.ide || !machines) throw new Declined(403, "IDE unavailable");
  const { kind, source, requestID, name } = body ?? {};
  const file = kind === "read" || kind === "save";
  if (file && (typeof name !== "string" || !/^[\p{L}\p{N}_][\p{L}\p{N}_. -]{0,88}\.(?:txt|md|json|csv|js|py|html?|css)$/iu.test(name)))
    throw new Declined(400, "Invalid file name");
  const command = typeof kind === "string" && commands.get(kind);
  if (!command || Object.keys(body ?? {}).length !== (file ? 4 : 3) || typeof requestID !== "string" ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(requestID) ||
      typeof source !== "string" || (kind === "files" || kind === "read" ? source !== "" : kind !== "save" && !source.trim()) || source.includes("\0"))
    throw new Declined(400, "Invalid workspace request");
  if (Buffer.byteLength(source) > 65_536) throw new Declined(413, "File too large");

  // Serialise admission across replicas. Keep only the request ID, never code or output.
  await inTransaction(pool, async client => {
    const allowed = await client.query("SELECT id FROM accounts WHERE id=$1 AND guest_left IS NULL AND stopped_at IS NULL FOR UPDATE", [account]);
    if (!allowed.rowCount) throw new Declined(403, "Unavailable");
    const active = await client.query("SELECT 1 FROM ide_runs WHERE account_id=$1 AND until_at>now()", [account]);
    if (active.rowCount) throw new Declined(409, "Busy");
    const fresh = await client.query("INSERT INTO ide_runs(account_id,request_id) VALUES($1,$2) ON CONFLICT DO NOTHING", [account, requestID]);
    if (!fresh.rowCount) throw new Declined(409, "Already submitted");
  });
  const watch = setInterval(async () => {
    try {
      const row = await pool.query("SELECT 1 FROM ide_runs WHERE account_id=$1 AND request_id=$2 AND NOT cancelled AND until_at>now()", [account, requestID]);
      if (!row.rowCount) cancel.abort();
    } catch { cancel.abort(); }
  }, 1000);
  try {
    const held = await hold(pool, account, config.grants, config.freeDailyUsd, {
      attemptKey:"ide:"+requestID.toLowerCase(), model: "computer", pot: "strong", requiresComputer: true, micros: computerReservation(seconds),
    });
    if (!held) throw new Declined(429, "Computer budget exhausted");
    const input = file ? JSON.stringify({ kind, name, text: source }) : source;
    const max = kind === "read" ? 65_536 : output;
    const ran = await machines.run(account, offline(command, seconds) + " 2>&1", {
      seconds, signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(105_000)]),
      most: max + 1, ...(input ? { stdin: Buffer.from(input) } : {}),
    },held.id);
    return { code: ran.code, timedOut: ran.late || ran.code === 124, lost: ran.lost,
      truncated: ran.out.length > max, output: file && ran.code !== 0 ? "" : ran.out.subarray(0, max).toString() };
  } catch (error) {
    if (error instanceof Halted) throw new Declined(403, "Unavailable");
    if (error instanceof Declined) throw error;
    // Never log provider details or replay an execution with an unknown outcome.
    throw new Declined(503, "Execution unconfirmed");
  } finally {
    clearInterval(watch);
    await pool.query("UPDATE ide_runs SET until_at=now() WHERE account_id=$1 AND request_id=$2", [account, requestID]);
  }
}
