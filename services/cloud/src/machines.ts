// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Where the computers of the accounts run: isolated virtual machines at Railway. Each one reaches the
 * internet and nothing else, not our database and not another machine.
 */
import type { Sandbox } from "railway";
import { SETUP, offline } from "./computer";
import { createHash } from "node:crypto";
import type pg from "pg";
import { computerResources } from "./pool-policy";
import type { Config } from "./config";

export type Ran = { code: number | null; out: Buffer; err: string; late: boolean };
export type TerminalIO = { output:(data:string)=>void; input?:()=>Promise<string> };
export type Continuous = { id:string; holder:string; freeDailyUsd:number; background:boolean; attach?:string; onSession?:(id:string)=>Promise<void> };
export type Order = { continuous?:Continuous; terminal?:TerminalIO; existingOnly?: boolean; seconds: number; stdin?: Uint8Array; /** Bytes of the output to keep. */ most?: number; signal?: AbortSignal };
export interface Machine {
  readonly id: string;
  readonly state?: "running" | "sleeping" | "unknown";
  /** Runs a command of this service as root. What a model wrote only goes in through `offline`. */
  run(command: string, order: Order): Promise<Ran>;
  /** Keeps the disk under a name. The same name again replaces it. */
  save(name: string): Promise<void>;
  end(): Promise<void>;
}
export interface Machines {
  /** A new machine: with the kept disk of that name, or a fresh one. */
  start(name?: string): Promise<Machine>;
  find(id: string): Promise<Machine | undefined>;
  forget(name: string): Promise<void>;
}

/** Longer than any pause of ours. Only a machine that everybody lost sight of ends this way. */
const LOST_MINUTES = 60;
const RESOURCES = computerResources;

// This check runs only on a new, empty system disk, never on a user's restore.
export const verifyBase = `set -eu
test -z "$(find /home/lukas/work -mindepth 1 -print -quit)"
test ! -e /home/lukas/.ssh
test ! -e /root/.npmrc
` + offline(`set -eu
test "$(id -un)" = lukas
interfaces="$(ip -o link show)"
test "$(echo "$interfaces" | wc -l)" = 1
echo "$interfaces" | grep -q ' lo:'
test -z "$(ip route show | grep -v ' dev lo ')"
test -z "$(ip -6 route show | grep -v ' dev lo ')"
test ! -w /etc
test -z "$(ls -A)"
python3 -B -c 'import pandas, docx, matplotlib, openpyxl, pptx, pypdf, reportlab, PIL, numpy; assert 6*7==42'
node -e 'if (6*7!==42) process.exit(1)'
for command in ffmpeg pandoc pdftotext jq git; do command -v "$command" >/dev/null; done`,60) + `
test -z "$(find /home/lukas/work -mindepth 1 -print -quit)"
sync`;

export function baseName(region: string) {
  return "lukas-base-v1-" + createHash("sha256").update(JSON.stringify([region,SETUP,verifyBase])).digest("hex").slice(0,20);
}

export function railwayMachines({ token, environment, region }: NonNullable<Config["computers"]>,
    sdk = () => import("railway")): Machines & {prepare(pool:pg.Pool):Promise<void>} {
  const options = {
    endpoint: "https://backboard.railway.com/graphql/v2", token, authType: "project-token" as const, environmentId: environment, verbose: false,
    fetch: ((url, init) => fetch(url, { ...init, redirect: "error", signal: AbortSignal.any([...(init?.signal ? [init.signal] : []), AbortSignal.timeout(60_000)]) })) as typeof fetch,
  };
  const base = baseName(region);
  const wanted = { ...options, networkIsolation:"ISOLATED" as const, resources:RESOURCES,
    destroyAfterIdleMinutes:LOST_MINUTES, domains:[], env:{} };
  const safe = (box:Sandbox) => {
    if (box.environmentId !== environment || box.networkIsolation !== "ISOLATED" ||
        box.domains.length || box.region !== region) throw Error("Unexpected computer placement");
  };
  const wrap = (box: Sandbox): Machine => ({
    id: box.id,
    state: box.status === "RUNNING" ? "running" : box.status === "SLEEPING" ? "sleeping" : "unknown",
    async run(command, { seconds, stdin, terminal, continuous, most = 1_000_000, signal }) {
      // What is printed can be bytes, for example a picture. Therefore it travels as text.
      const live = !!terminal;
      const script = live ? command : `set -o pipefail; { ${command}\n} | head -c ${most} | base64 -w0`;
      const options = { ...(!continuous?{timeoutSec:seconds+20,ephemeral:true}:{}), maxOutputBytes:live?most:most*2,
        ...(signal?{signal}:{}), ...(!continuous?.attach && (stdin||terminal?.input)?{stdin:true}:{}),
        ...(terminal?{onStdout:(chunk:string|Uint8Array)=>terminal.output(typeof chunk==="string"?chunk:Buffer.from(chunk).toString())}:{}) };
      const handle = continuous?.attach ? box.exec({sessionName:continuous.attach},options) : box.exec(script,options);
      if (continuous && !continuous.attach) {
        try { await continuous.onSession!(await handle.sessionName); }
        catch(error) { await handle.kill(); await Promise.resolve(handle).catch(()=>{}); throw error; }
      }
      if (stdin) void (async()=>{
        for(let i=0;i<stdin.length;i+=65536) await handle.stdin.write(stdin.subarray(i,i+65536));
        await handle.stdin.end();
      })().catch(()=>undefined);
      let busy=false;
      const poll=terminal?.input ? setInterval(async()=>{
        if (busy || signal?.aborted) return;
        busy=true;
        try {
          const line=await terminal.input!();
          if(line) await handle.stdin.write(Buffer.from(line));
        } catch { clearInterval(poll); await Promise.resolve(handle.stdin.end()).catch(()=>undefined); }
        finally { busy=false; }
      },400) : undefined;
      try {
        const result=await handle;
        return {code:result.exitCode,out:Buffer.from(result.stdout,live?"utf8":"base64"),err:result.stderr,late:result.timedOut};
      } finally { clearInterval(poll); }
    },
    save: async (name) => {
      if (name.startsWith("lukas-base-")) throw Error("System checkpoint is read-only");
      await box.checkpoint(name);
    },
    end: () => box.destroy(),
  });
  return {
    // The deployment prepares a single system disk under a session lock. No
    // account, customer disk, application files or application env are mounted.
    async prepare(pool) {
      const connection = await pool.connect();
      try {
        const {rows:[lock]} = await connection.query("SELECT pg_try_advisory_lock(726513920) AS acquired");
        if (!lock.acquired) return;
        const {Sandbox} = await sdk();
        const bases = await Sandbox.checkpoints(options);
        if (bases.some(c => c.environmentId === environment && c.key === base)) return;
        const builder = await Sandbox.create({ ...wanted, region, destroyAfterIdleMinutes:15 });
        try {
          safe(builder);
          for (const [command,timeoutSec] of [[`exec >/dev/null 2>&1\n` + SETUP,600],[verifyBase,100]] as const) {
            const result = await builder.exec(command,{timeoutSec,ephemeral:true,maxOutputBytes:4096});
            if (result.timedOut || result.exitCode !== 0) throw Error("Computer base preparation failed");
          }
          const saved = await builder.checkpoint(base);
          if (saved.key !== base || saved.environmentId !== environment) throw Error("Checkpoint confirmation missing");
        } finally { await builder.destroy(); }
      } finally {
        // Closing the dedicated connection also releases the session lock after failures.
        connection.release(true);
      }
    },
    async start(name) {
      const { Sandbox } = await sdk();
      if (name !== undefined && !/^lukas-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(name))
        throw Error("Invalid private computer name");
      // A missing user disk must never be replaced with a fresh one.
      const box = await Sandbox.create(name ?? base, wanted);
      try { safe(box); }
      catch (error) {
        await box.destroy().catch(() => undefined);
        throw error;
      }
      return wrap(box);
    },
    async find(id) {
      const { Sandbox, SandboxNotFoundError } = await sdk();
      try {
        const box = await Sandbox.connect(id, options);
        safe(box);
        if (!["RUNNING","SLEEPING"].includes(box.status)) throw Error("Computer state unconfirmed");
        return wrap(box);
      } catch (error) {
        if (error instanceof SandboxNotFoundError) return;
        throw error;
      }
    },
    async forget(name) {
      if (name.startsWith("lukas-base-")) throw Error("System checkpoint is read-only");
      const { Sandbox } = await sdk();
      for (const kept of await Sandbox.checkpoints(options)) if (kept.environmentId === environment && kept.key === name) await Sandbox.deleteCheckpoint(kept.id, options);
    },
  };
}
