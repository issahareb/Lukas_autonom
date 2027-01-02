// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type pg from "pg";
import { Declined } from "./chat";
import { computerReservation, offline, quote, type Computers } from "./computer";
import type { Config } from "./config";
import { inTransaction } from "./db";
import { Halted, hold, planOf, type Hold } from "./plans";

const output = 32_768;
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

export class WorkspaceError extends Declined {
  constructor(status: number, readonly reason: string, message: string) { super(status, message); }
}

/** Same account disk, isolated environment and budget as computer_run. No model,
 * account selector, command line, URL, directory or caller-supplied environment. */
export async function runInWorkspace(pool: pg.Pool, config: Config, machines: Computers | undefined,
  account: string, body: Record<string, unknown> | undefined, cancel: AbortController,
  stillAuthorized?: () => Promise<boolean>) {
  if (!config.ide || !machines) throw new WorkspaceError(403, "unavailable", "Cloud computer unavailable");
  const { kind, requestID } = body ?? {};
  const file = kind === "read" || kind === "save";
  const reading = kind === "read" || kind === "files";
  if (typeof kind !== "string" || !commands.has(kind))
    throw new WorkspaceError(400, "operation", "Unknown operation");
  const command = commands.get(kind)!;
  if (typeof requestID !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(requestID))
    throw new WorkspaceError(400, "request_id", "A UUID is required for requestID");
  const fields = file ? ["requestID","kind","source","name","filename"] : ["requestID","kind","source"];
  if (Object.keys(body ?? {}).some(key => !fields.includes(key)) ||
      (body?.name !== undefined && body.filename !== undefined))
    throw new WorkspaceError(400, "fields", "Unexpected or conflicting fields");
  const name = body?.name ?? body?.filename;
  if (file && (typeof name !== "string" || Buffer.byteLength(name) > 255 ||
      !/^[\p{L}\p{N}_][\p{L}\p{N}_. -]{0,88}\.(?:txt|md|json|csv|js|py|html?|css)$/iu.test(name)))
    throw new WorkspaceError(400, "filename", "Use a simple supported file name without a path");
  const source = reading && body?.source === undefined ? "" : body?.source;
  if (typeof source !== "string" || (reading ? source !== "" : kind !== "save" && !source.trim()) || source.includes("\0"))
    throw new WorkspaceError(400, "source", reading ? "Omit source when reading" : "Check the text or program");
  if (Buffer.byteLength(source) > 65_536) throw new WorkspaceError(413, "size", "File exceeds 64 KiB");

  const input = file ? JSON.stringify({kind,name,text:source}) : source;
  return runPrepared(pool,config,machines,account,requestID,cancel,{
    command:offline(command,30)+" 2>&1", seconds:30, max:kind==="read"?65_536:output,
    stdin:Buffer.from(input), file
  },stillAuthorized);
}

// Internal entry point. Never pass a request body here. Commands are produced
// by offline() or the strict package installer, never raw model text.
export async function runPrepared(pool:pg.Pool, config:Config, machines:Computers,
  account:string, requestID:string, cancel:AbortController,
  job:{continuous?:import("./machines").Continuous; lane?:string; command:string; seconds:number; max:number; stdin?:Buffer; file?:boolean;
    load?: (signal:AbortSignal)=>Promise<Buffer>; terminal?:import("./machines").TerminalIO},
  stillAuthorized?:()=>Promise<boolean>) {
  const {seconds,max,file}=job;
  if (!config.ide) throw new WorkspaceError(403,"access","IDE disabled");
  // Serialise admission across replicas. Keep only the request ID, never code or output.
  await inTransaction(pool, async client => {
    const allowed = await client.query("SELECT id FROM accounts WHERE id=$1 AND guest_left IS NULL AND stopped_at IS NULL FOR UPDATE", [account]);
    if (!allowed.rowCount) throw new WorkspaceError(403, "access", "Check plan or emergency stop");
    const active = await client.query("SELECT 1 FROM ide_runs WHERE account_id=$1 AND until_at>now() AND ($2::text IS NULL OR lane IS NULL OR lane=$2)", [account,job.lane??null]);
    if (active.rowCount) throw new WorkspaceError(409, "busy", "Another computer request is active");
    const fresh = await client.query("INSERT INTO ide_runs(account_id,request_id,until_at,lane) VALUES($1,$2,now()+make_interval(secs=>$3),$4) ON CONFLICT DO NOTHING", [account, requestID, seconds+390,job.lane??null]);
    if (!fresh.rowCount) throw new WorkspaceError(409, "duplicate", "Already submitted");
  });
  let reservation: Hold | undefined;
  let dispatched = false;
  let limit: "monthly" | "shared" | undefined;
  const boot = new AbortController();
  const startupTimer = setTimeout(() => boot.abort(), 240_000);
  const watch = setInterval(async () => {
    try {
      const row = await pool.query("SELECT 1 FROM ide_runs r JOIN accounts a ON a.id=r.account_id WHERE account_id=$1 AND request_id=$2 AND NOT cancelled AND until_at>now() AND a.stopped_at IS NULL AND a.guest_left IS NULL", [account, requestID]);
      if (!row.rowCount || (stillAuthorized && !await stillAuthorized())) cancel.abort();
    } catch { cancel.abort(); }
  }, 1000);
  try {
    if (stillAuthorized && !await stillAuthorized()) throw new Halted("Access ended");
    reservation = await hold(pool, account, config.grants, config.freeDailyUsd, {
      onComputerLimit: reason => { limit = reason; },
      background:job.continuous?.background, attemptKey:"ide:"+requestID.toLowerCase(), model: "computer", pot: "strong", requiresComputer: true, micros: computerReservation(seconds),
    });
    if (!reservation) {
      if (limit === "shared") throw new WorkspaceError(429, "shared", "Shared computer budget is temporarily unavailable");
      throw new WorkspaceError(429, "monthly", "Not enough remaining plan credit for this computer operation");
    }
    const signal = AbortSignal.any([cancel.signal, boot.signal, ...(job.continuous?[]:[AbortSignal.timeout((seconds+340)*1000)])]);
    const stdin=job.load ? await job.load(signal) : job.stdin;
    signal.throwIfAborted();
    const ran = await machines.run(account, job.command, {
      seconds, signal, continuous:job.continuous,terminal:job.terminal, most:max+1, ...(stdin?.length ? {stdin} : {}),
    },reservation.id, async () => {
      clearTimeout(startupTimer);
      signal.throwIfAborted();
      if (!(await planOf(pool, account, config.grants)).plan.computer) throw new Halted("Access ended");
      const started = await pool.query(
        `UPDATE ide_runs r SET executing=true FROM accounts a
          WHERE r.account_id=$1 AND r.request_id=$2 AND a.id=r.account_id AND a.stopped_at IS NULL
          AND a.guest_left IS NULL AND NOT r.cancelled AND NOT r.executing AND r.until_at>now()`, [account,requestID]);
      if (!started.rowCount || (stillAuthorized && !await stillAuthorized())) throw new Halted("Stopped");
      signal.throwIfAborted();
      if(job.continuous){
        const durable=await pool.query(`UPDATE project_runs SET dispatched=true,heartbeat=now()
          WHERE account_id=$1 AND id=$2 AND holder=$3 AND phase='active' AND NOT dispatched
          AND input_digest IS NOT NULL AND target_digest IS NOT NULL`,[account,requestID,job.continuous.holder]);
        if(!durable.rowCount)throw new Halted("Project claim lost");
      }
      dispatched = true;
    });
    return { micros:ran.micros, code: ran.code, timedOut: ran.late || ran.code === 124, lost: ran.lost,
      truncated: ran.out.length > max, output: file && ran.code !== 0 ? "" : ran.out.subarray(0, max).toString() };
  } catch (error) {
    // Only refund when the user command provably never reached the provider.
    // Once dispatched the normal meter/reconciliation path owns the hold.
    if (reservation && !dispatched) {
      if (reservation.operatorComputer) await machines.cancelBeforeDispatch(account,reservation);
      else await reservation.settle(0);
    }
    if (error instanceof Halted) throw new WorkspaceError(403, "access", "Check plan or emergency stop");
    if (error instanceof Declined) throw error;
    // Never log provider details or replay an execution with an unknown outcome.
    if (!dispatched) throw new WorkspaceError(503, "startup", "Computer not ready. Nothing ran.");
    throw new WorkspaceError(503, "unknown", "Execution unconfirmed. Check files before retrying.");
  } finally {
    clearTimeout(startupTimer);
    clearInterval(watch);
    await pool.query("UPDATE ide_runs SET until_at=now() WHERE account_id=$1 AND request_id=$2", [account, requestID]);
  }
}
