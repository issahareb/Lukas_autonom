// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Operational settings from the dashboard: heartbeat and premium models. HEARTBEAT: how often Lukas looks on his own
 * to see if there is something to do. In addition, he wakes up earlier when something moves (new
 * response, target or approval change, several new errors, autonomie-anlagen.ts), and at the times of
 * his standing orders (schedule.ts). IDLE: how long he waits without any reason at all until he still
 * works. Never shorter than the heartbeat (otherwise ineffective, see autonomie-anschluss.ts).
 * "Only on occasion" = 0. PREMIUM: what happens at a hard task (lib/lukas-core/src/model/escalation.ts):
 * "fragen" shows a card in the chat, "automatisch" switches without asking, "aus" never switches. Priority as in the model
 * selection: a set environment variable wins at the hoster (LUKAS_AUTONOMY_INTERVAL_MIN,
 * LUKAS_AUTONOMY_MIN_PAUSE_MIN); the dashboard shows this. COLOUR: the colour of his eyes and his light, the
 * same in the dashboard and in the app.
 */
import { setEscalationMode, isEscalationMode, premiumCandidatesNow, modelSwitchLog, type EscalationMode } from "../../../../lib/lukas-core/src/model/escalation";
import { frontierModelsNow } from "../../../../lib/lukas-core/src/model/frontier";

export type Runtime = {
  /** Minutes between two heartbeats; 0 = heartbeat off. */
  herzschlagMin: number;
  /** At most, as many minutes without an occasion; 0 = only on occasion. */
  ruhetaktMin: number;
  /** Frontier models for hard tasks: ask in the chat (standard), switch automatically or never. */
  premium: EscalationMode;
  /** The colour of his eyes and his light, "#rrggbb". */
  farbe: string;
};

export const HEARTBEAT_STANDARD = 270;
export const HEARTBEAT_MIN = 10;
export const HEARTBEAT_MAX = 24 * 60;
export const IDLE_INTERVAL_MAX = 7 * 24 * 60;
export const COLOUR_STANDARD = "#a9c4ff";
export const isColour = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

const STANDARD: Runtime = { herzschlagMin: HEARTBEAT_STANDARD, ruhetaktMin: HEARTBEAT_STANDARD, premium: "fragen", farbe: COLOUR_STANDARD };

function whole(value: unknown): number | undefined {
  const n = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? Math.round(n) : undefined;
}

/** Unknown things fade away, numbers are placed in the allowed range. */
export function cleanRuntime(raw: unknown, basis: Runtime = STANDARD): Runtime {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  let heart = whole(r.herzschlagMin) ?? basis.herzschlagMin;
  if (heart !== 0) heart = Math.min(HEARTBEAT_MAX, Math.max(HEARTBEAT_MIN, heart));
  let idle = whole(r.ruhetaktMin) ?? basis.ruhetaktMin;
  if (idle !== 0) idle = Math.min(IDLE_INTERVAL_MAX, Math.max(heart || HEARTBEAT_MIN, idle));
  // The former switch only knew on and off. A saved "off" stays off, "on" now asks first.
  const former = typeof r.premiumErlaubt === "boolean" ? (r.premiumErlaubt ? "fragen" : "aus") : undefined;
  return {
    herzschlagMin: heart, ruhetaktMin: idle, premium: isEscalationMode(r.premium) ? r.premium : former ?? basis.premium,
    farbe: isColour(r.farbe) ? r.farbe.toLowerCase() : basis.farbe,
  };
}

let current: Runtime = STANDARD;
const observer = new Set<() => void>();

export function setRuntime(raw: unknown): void {
  const before = current;
  current = Object.freeze(cleanRuntime(raw, STANDARD));
  setEscalationMode(current.premium);
  if (before.herzschlagMin !== current.herzschlagMin || before.ruhetaktMin !== current.ruhetaktMin) {
    for (const f of observer) f();
  }
}
export function runtimeNow(): Runtime {
  return current;
}
/** Called when heartbeat or rest time changes (autonomy.ts reschedules). */
export function atIntervalChange(f: () => void): () => void {
  observer.add(f);
  return () => observer.delete(f);
}

function envMin(name: string): number | undefined {
  const v = process.env[name]?.trim();
  if (!v) return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** Heartbeat in minutes, which is just valid, and where it comes from. 0 = from. */
export function heartbeat(): { minuten: number; quelle: "variable" | "dashboard" } {
  const env = envMin("LUKAS_AUTONOMY_INTERVAL_MIN");
  return env !== undefined ? { minuten: env, quelle: "variable" } : { minuten: current.herzschlagMin, quelle: "dashboard" };
}
/** Rest in minutes, which is just valid. 0 = only on occasion. */
export function idleInterval(): { minuten: number; quelle: "variable" | "dashboard" } {
  const env = envMin("LUKAS_AUTONOMY_MIN_PAUSE_MIN");
  // As before: 0 or nonsense in the variable counts as "not set".
  return env !== undefined && env > 0 ? { minuten: env, quelle: "variable" } : { minuten: current.ruhetaktMin, quelle: "dashboard" };
}

/** For the dashboard: Setting what applies and what premium model it would be. */
/*
 * When does the heart sleep next? Only autonomy.ts knows that — but it shouldn't import the route
 * (the brain, tools and phone into every building API building block).
 */
type HeartbeatStand = { naechster: string | null; letzter: string | null };
let readHeartbeat: () => HeartbeatStand = () => ({ naechster: null, letzter: null });
export function reportHeartbeatSource(f: () => HeartbeatStand): void { readHeartbeat = f; }

export function runtimeOverview() {
  const snapshot = readHeartbeat();
  return {
    betrieb: current,
    herzschlag: heartbeat(),
    ruhetakt: idleInterval(),
    premiumKandidaten: premiumCandidatesNow(),
    frontierModelle: frontierModelsNow(),
    modellWechsel: modelSwitchLog().slice(0, 20),
    naechsterHerzschlag: snapshot.naechster,
    letzterLauf: snapshot.letzter,
  };
}

// Preserve the existing module API for consumers.
export type { Runtime as Betrieb };
export { HEARTBEAT_STANDARD as HERZSCHLAG_STANDARD };
export { HEARTBEAT_MIN as HERZSCHLAG_MIN };
export { HEARTBEAT_MAX as HERZSCHLAG_MAX };
export { IDLE_INTERVAL_MAX as RUHETAKT_MAX };
export { cleanRuntime as bereinigeBetrieb };
export { setRuntime as setzeBetrieb };
export { runtimeNow as betriebJetzt };
export { atIntervalChange as beiTaktAenderung };
export { heartbeat as herzschlag };
export { idleInterval as ruhetakt };
export { reportHeartbeatSource as meldeHerzschlagQuelle };
export { runtimeOverview as betriebUebersicht };
