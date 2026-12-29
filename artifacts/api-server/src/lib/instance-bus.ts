// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Multiple instances, one Lukas (Roadmap OPS-01/OPS-02). BEFORE, it was implied that there is
 * exactly one process, and a stop for a conversation was only in the memory of the instance that
 * received the request — the train was on another, it was on. The emergency stop arrived via the
 * 15-second match, i.e. up to 15 seconds too late. NOW each instance sends such events to everyone
 * else via Postgres NOTIFY. No additional service (Redis or ae): the database is there anyway, and
 * LISTEN/NOTIFY is transaction-secure and cheap. WHAT IT DOES NOT SET. The 15-second comparison of
 * the emergency stop remains: if the notification fails (connection cancellation), it continues to
 * work. The bus accelerates, it is never the only way. ROLLEN. LUKAS_ROLLE=web does not start any
 * background work (autonomy, consolidation, continuous contracts, recalls ...), LUKAS-ROLLE = worker
 * already. Without indication ("everything"), one instance does both — as before. Double runs
 * prevent the advisory locks in run-lock.ts anyway.
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { logger } from "./logger";

export const CHANNEL = "lukas_ereignis";
export const INSTANCE_ID = randomUUID();

export type Role = "alles" | "web" | "worker";
export function lukasRole(env: NodeJS.ProcessEnv = process.env): Role {
  const r = String(env.LUKAS_ROLLE ?? "").trim().toLowerCase();
  return r === "web" || r === "worker" ? r : "alles";
}
/** Does background work occur in this instance? */
export function backgroundHere(env: NodeJS.ProcessEnv = process.env): boolean {
  return lukasRole(env) !== "web";
}

export type Event =
  | { art: "notstopp" }
  | { art: "stopp"; conversationId: number; turnKey?: string }
  | { art: "frontier"; conversationId: number; id: string; erlauben: boolean; modell?: string };

type Envelope = Event & { von: string };

/** Only known, well-formed events; everything else is rejected. */
export function readEnvelope(raw: string | undefined): Envelope | null {
  if (!raw || raw.length > 2000) return null;
  try {
    const j = JSON.parse(raw) as Record<string, unknown>;
    if (typeof j.von !== "string") return null;
    if (j.art === "notstopp") return { art: "notstopp", von: j.von };
    if (j.turnKey !== undefined && (typeof j.turnKey !== "string" || !/^[a-f0-9-]{36}$/i.test(j.turnKey))) return null;
    if (j.art === "stopp" && Number.isInteger(j.conversationId) && (j.conversationId as number) > 0)
      return { art: "stopp", conversationId: j.conversationId as number, ...(typeof j.turnKey === "string" ? { turnKey: j.turnKey } : {}), von: j.von };
    if (j.art === "frontier" && Number.isInteger(j.conversationId) && (j.conversationId as number) > 0 &&
      typeof j.id === "string" && /^[a-f0-9-]{36}$/i.test(j.id) && typeof j.erlauben === "boolean" &&
      (j.modell === undefined || (typeof j.modell === "string" && j.modell.length <= 200)))
      return { art: "frontier", conversationId: j.conversationId as number, id: j.id, erlauben: j.erlauben,
        ...(typeof j.modell === "string" ? { modell: j.modell } : {}), von: j.von };
  } catch { /* verworfen */ }
  return null;
}

let sender: pg.Pool | null = null;
function senderPool(): pg.Pool | null {
  if (!process.env.DATABASE_URL) return null;
  if (!sender) {
    // allowExitOnIdle: an emergency stop signal must not keep the process alive. The error listener
    // detects a connection terminated in idle mode (DB restart, failover); without it, the whole
    // process controls.
    sender = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1, idleTimeoutMillis: 30_000, allowExitOnIdle: true });
    sender.on("error", (err) => logger.warn({ err }, "Instance bus: transmission connection lost in idle"));
  }
  return sender;
}

/** Let's never throw: local effect is already there. */
export async function sendEvent(e: Event): Promise<void> {
  const p = senderPool();
  if (!p) return;
  try { await p.query("SELECT pg_notify($1, $2)", [CHANNEL, JSON.stringify({ ...e, von: INSTANCE_ID })]); }
  catch (err) { logger.warn({ err, art: e.art }, "Unsent instance event"); }
}

export type Recipient = { notstopp: () => unknown; stopp: (conversationId: number, turnKey?: string) => unknown;
  frontier?: (conversationId: number, id: string, allow: boolean, model?: string) => unknown };

let listener: pg.Client | null = null;
let active = false;
let againTimer: ReturnType<typeof setTimeout> | undefined;

export function startInstanceBus(reception: Recipient, waitingTimeMs = 5_000): void {
  if (active || !process.env.DATABASE_URL) return;
  active = true;
  const connectValue = async (): Promise<void> => {
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL, keepAlive: true, connectionTimeoutMillis: 10_000 });
    const newValue = () => {
      if (listener === c) listener = null;
      c.end().catch(() => {});
      if (active && !againTimer) againTimer = setTimeout(() => { againTimer = undefined; void connectValue(); }, waitingTimeMs);
    };
    c.on("error", (err) => { logger.warn({ err }, "Instance bus: connection lost, reconnect"); newValue(); });
    c.on("end", () => { if (listener === c) newValue(); });
    c.on("notification", (n) => {
      if (n.channel !== CHANNEL) return;
      const u = readEnvelope(n.payload);
      if (!u || u.von === INSTANCE_ID) return;
      try {
        if (u.art === "notstopp") void Promise.resolve(reception.notstopp()).catch(() => {});
        else if (u.art === "frontier") reception.frontier?.(u.conversationId, u.id, u.erlauben, u.modell);
        else reception.stopp(u.conversationId, u.turnKey);
      } catch (err) { logger.warn({ err, art: u.art }, "Unprocessed instance event"); }
    });
    try {
      await c.connect();
      await c.query(`LISTEN ${CHANNEL}`);
      if (!active) { await c.end(); return; }
      listener = c;
      logger.info({ instanz: INSTANCE_ID.slice(0, 8), rolle: lukasRole() }, "Instance bus connected");
    } catch (err) {
      logger.warn({ err }, "Instance bus: no connection, new attempt follows");
      newValue();
    }
  };
  void connectValue();
}

export async function stopInstanceBus(): Promise<void> {
  active = false;
  if (againTimer) clearTimeout(againTimer);
  againTimer = undefined;
  const c = listener; listener = null;
  await c?.end().catch(() => {});
  const s = sender; sender = null;
  await s?.end().catch(() => {});
}

/** For diagnosis and tests. */
export function instanceBusConnected(): boolean { return listener !== null; }

// Preserve the existing module API for consumers.
export { CHANNEL as KANAL };
export { INSTANCE_ID as INSTANZ_ID };
export type { Role as Rolle };
export { lukasRole as lukasRolle };
export { backgroundHere as hintergrundHier };
export type { Event as Ereignis };
export { readEnvelope as leseUmschlag };
export { sendEvent as sendeEreignis };
export type { Recipient as Empfaenger };
export { startInstanceBus as starteInstanzBus };
export { stopInstanceBus as stoppeInstanzBus };
export { instanceBusConnected as instanzBusVerbunden };
