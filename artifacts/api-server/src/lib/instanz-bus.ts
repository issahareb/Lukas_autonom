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
 * prevent the advisory locks in lauf-sperre.ts anyway.
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { logger } from "./logger";

export const KANAL = "lukas_ereignis";
export const INSTANZ_ID = randomUUID();

export type Rolle = "alles" | "web" | "worker";
export function lukasRolle(env: NodeJS.ProcessEnv = process.env): Rolle {
  const r = String(env.LUKAS_ROLLE ?? "").trim().toLowerCase();
  return r === "web" || r === "worker" ? r : "alles";
}
/** Does background work occur in this instance? */
export function hintergrundHier(env: NodeJS.ProcessEnv = process.env): boolean {
  return lukasRolle(env) !== "web";
}

export type Ereignis =
  | { art: "notstopp" }
  | { art: "stopp"; conversationId: number };

type Umschlag = Ereignis & { von: string };

/** Only known, well-formed events; everything else is rejected. */
export function leseUmschlag(roh: string | undefined): Umschlag | null {
  if (!roh || roh.length > 2000) return null;
  try {
    const j = JSON.parse(roh) as Record<string, unknown>;
    if (typeof j.von !== "string") return null;
    if (j.art === "notstopp") return { art: "notstopp", von: j.von };
    if (j.art === "stopp" && Number.isInteger(j.conversationId) && (j.conversationId as number) > 0)
      return { art: "stopp", conversationId: j.conversationId as number, von: j.von };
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
export async function sendeEreignis(e: Ereignis): Promise<void> {
  const p = senderPool();
  if (!p) return;
  try { await p.query("SELECT pg_notify($1, $2)", [KANAL, JSON.stringify({ ...e, von: INSTANZ_ID })]); }
  catch (err) { logger.warn({ err, art: e.art }, "Unsent instance event"); }
}

export type Empfaenger = { notstopp: () => unknown; stopp: (conversationId: number) => unknown };

let hoerer: pg.Client | null = null;
let aktiv = false;
let wiederTimer: ReturnType<typeof setTimeout> | undefined;

export function starteInstanzBus(empfang: Empfaenger, wartezeitMs = 5_000): void {
  if (aktiv || !process.env.DATABASE_URL) return;
  aktiv = true;
  const verbinde = async (): Promise<void> => {
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL, keepAlive: true, connectionTimeoutMillis: 10_000 });
    const neu = () => {
      if (hoerer === c) hoerer = null;
      c.end().catch(() => {});
      if (aktiv && !wiederTimer) wiederTimer = setTimeout(() => { wiederTimer = undefined; void verbinde(); }, wartezeitMs);
    };
    c.on("error", (err) => { logger.warn({ err }, "Instance bus: connection lost, reconnect"); neu(); });
    c.on("end", () => { if (hoerer === c) neu(); });
    c.on("notification", (n) => {
      if (n.channel !== KANAL) return;
      const u = leseUmschlag(n.payload);
      if (!u || u.von === INSTANZ_ID) return;
      try {
        if (u.art === "notstopp") void Promise.resolve(empfang.notstopp()).catch(() => {});
        else empfang.stopp(u.conversationId);
      } catch (err) { logger.warn({ err, art: u.art }, "Unprocessed instance event"); }
    });
    try {
      await c.connect();
      await c.query(`LISTEN ${KANAL}`);
      if (!aktiv) { await c.end(); return; }
      hoerer = c;
      logger.info({ instanz: INSTANZ_ID.slice(0, 8), rolle: lukasRolle() }, "Instance bus connected");
    } catch (err) {
      logger.warn({ err }, "Instance bus: no connection, new attempt follows");
      neu();
    }
  };
  void verbinde();
}

export async function stoppeInstanzBus(): Promise<void> {
  aktiv = false;
  if (wiederTimer) clearTimeout(wiederTimer);
  wiederTimer = undefined;
  const c = hoerer; hoerer = null;
  await c?.end().catch(() => {});
  const s = sender; sender = null;
  await s?.end().catch(() => {});
}

/** For diagnosis and tests. */
export function instanzBusVerbunden(): boolean { return hoerer !== null; }
