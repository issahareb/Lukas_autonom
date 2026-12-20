// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from "node:crypto";

type Session = {
  on(event: "error", fn: (error: Error) => void): unknown;
  removeListener(event: "error", fn: (error: Error) => void): unknown;
  query(sql: string, values: string[]): Promise<unknown>;
  release(discard?: boolean): void;
};
export type ActionLease = { owner: string; assertLive(): void };

/** A single checked-out session per group of overlapping actions, never an
 * open transaction during external work. PostgreSQL releases the session
 * lock when the connection dies, including on SIGKILL. A process ID alone
 * cannot establish that the previous instance went away.
 */
export function createActionLease(processId: string, connect: () => Promise<Session>) {
  async function open(owner: string) {
    const client = await connect();
    let lost = false;
    const disconnected = () => {
      lost = true;
      if (active?.owner === owner) active = undefined;
    };
    client.on("error", disconnected);
    try {
      await client.query("SELECT pg_advisory_lock(hashtextextended($1, 73))", [owner]);
    } catch (error) {
      client.removeListener("error", disconnected);
      client.release(true);
      throw error;
    }
    return {
      owner,
      assertLive() {
        if (lost) throw Error("Action session lost before dispatch");
      },
      async close() {
        try {
          if (!lost) await client.query("SELECT pg_advisory_unlock(hashtextextended($1, 73))", [owner]);
        } catch {
          lost = true;
        } finally {
          client.removeListener("error", disconnected);
          client.release(lost);
        }
      },
    };
  }
  type Group = { owner: string; users: number; ready: ReturnType<typeof open> };
  let active: Group | undefined;
  return {
    activeOwner() {
      return active?.owner ?? null;
    },
    async run<T>(work: (lease: ActionLease) => Promise<T>): Promise<T> {
      if (!active) {
        const owner = "v2:" + processId + ":" + randomUUID();
        active = { owner, users: 0, ready: open(owner) };
      }
      const group = active;
      group.users++;
      try {
        const lease = await group.ready;
        lease.assertLive();
        return await work(lease);
      } finally {
        if (--group.users === 0) {
          if (active === group) active = undefined;
          const lease = await group.ready.catch(() => undefined);
          await lease?.close();
        }
      }
    },
  };
}
