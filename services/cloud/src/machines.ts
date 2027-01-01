// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Where the computers of the accounts run: isolated virtual machines at Railway. Each one reaches the
 * internet and nothing else, not our database and not another machine.
 */
import type { Sandbox } from "railway";
import { SETUP } from "./computer";
import { computerResources } from "./pool-policy";
import type { Config } from "./config";

export type Ran = { code: number | null; out: Buffer; err: string; late: boolean };
export type Order = { existingOnly?: boolean; seconds: number; stdin?: Uint8Array; /** Bytes of the output to keep. */ most?: number; signal?: AbortSignal };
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

export function railwayMachines({ token, environment, region }: NonNullable<Config["computers"]>): Machines {
  const options = {
    endpoint: "https://backboard.railway.com/graphql/v2", token, authType: "project-token" as const, environmentId: environment, verbose: false,
    fetch: ((url, init) => fetch(url, { ...init, redirect: "error", signal: AbortSignal.any([...(init?.signal ? [init.signal] : []), AbortSignal.timeout(60_000)]) })) as typeof fetch,
  };
  const wrap = (box: Sandbox): Machine => ({
    id: box.id,
    state: box.status === "RUNNING" ? "running" : box.status === "SLEEPING" ? "sleeping" : "unknown",
    async run(command, { seconds, stdin, most = 1_000_000, signal }) {
      // What is printed can be bytes, for example a picture. Therefore it travels as text.
      const handle = box.exec(`set -o pipefail; { ${command}\n} | head -c ${most} | base64 -w0`, { timeoutSec: seconds + 20, maxOutputBytes: most * 2, ephemeral: true, ...(signal ? { signal } : {}), ...(stdin ? { stdin: true } : {}) });
      // Whether everything arrived is for the command to say.
      if (stdin) void handle.stdin.write(stdin).then(() => handle.stdin.end()).catch(() => undefined);
      const result = await handle;
      return { code: result.exitCode, out: Buffer.from(result.stdout, "base64"), err: result.stderr, late: result.timedOut };
    },
    save: async (name) => { await box.checkpoint(name); },
    end: () => box.destroy(),
  });
  return {
    async start(name) {
      const { Sandbox } = await import("railway");
      const wanted = { ...options, networkIsolation: "ISOLATED" as const, resources: RESOURCES, destroyAfterIdleMinutes: LOST_MINUTES };
      // Railway builds the fresh disk once and keeps it. A kept disk starts where it was made.
      const box = name ? await Sandbox.create(name, wanted) : await Sandbox.create(Sandbox.template().run(SETUP), { ...wanted, region });
      if (box.networkIsolation !== "ISOLATED" || box.domains.length || !name && box.region !== region) {
        await box.destroy().catch(() => undefined);
        throw Error("The machine is not the one that was ordered");
      }
      return wrap(box);
    },
    async find(id) {
      const { Sandbox, SandboxNotFoundError } = await import("railway");
      try {
        const box = await Sandbox.connect(id, options);
        return ["RUNNING", "SLEEPING"].includes(box.status) ? wrap(box) : undefined;
      } catch (error) {
        if (error instanceof SandboxNotFoundError) return;
        throw error;
      }
    },
    async forget(name) {
      const { Sandbox } = await import("railway");
      for (const kept of await Sandbox.checkpoints(options)) if (kept.key === name) await Sandbox.deleteCheckpoint(kept.id, options);
    },
  };
}
