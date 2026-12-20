// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Operational settings from the dashboard: heartbeat and premium escalation. HEART-BLAG — how often
 * Lukas looks on his own to see if there is something to do. In addition, it automatically wakes up
 * earlier when something moves (new response, target or approval change, several new errors —
 * autonomie-anlagen.ts), and at the times of its continuous submissions (schedule.ts). RUHETAKT —
 * how long he waits without any reason at all, until he still works. Never more kuerzer than the
 * heartbeat (otherwise ineffective, see autonomie-anschluss.ts). "Only on occasion" = 0. PREMIUM —
 * is Lukas allowed to switch to expensive models for heavy tasks? Standard off
 * (lib/lukas-core/src/model/escalation.ts).Supplier change — may this escalation go to another
 * connected provider if your own has no stronger model? Priority as in the model selection: a set
 * environment variable wins at the hoster (LUKAS_AUTONOMY_INTERVAL_MIN,
 * LUKAS_AutONOMY-MIN_PAUSE_MIN); the dashboard shows this.
 */
import { setzeEskalationErlaubt as setEscalationAllowed, setzeAnbieterWechselErlaubt as setProviderSwitchAllowed, premiumKandidatenJetzt as premiumCandidatesNow, modellWechselProtokoll as modelSwitchLog } from "../../../../lib/lukas-core/src/model/escalation";

type Runtime = {
  /** Minutes between two heartbeats; 0 = heartbeat off. */
  herzschlagMin: number;
  /** At most, as many minutes without an occasion; 0 = only on occasion. */
  ruhetaktMin: number;
  premiumErlaubt: boolean;
  /** Escalation may change providers (standard: no). */
  anbieterWechselErlaubt: boolean;
};

const HEARTBEAT_STANDARD = 270;
const HEARTBEAT_MIN = 10;
const HEARTBEAT_MAX = 24 * 60;
const IDLE_INTERVAL_MAX = 7 * 24 * 60;

const STANDARD: Runtime = { herzschlagMin: HEARTBEAT_STANDARD, ruhetaktMin: HEARTBEAT_STANDARD, premiumErlaubt: false, anbieterWechselErlaubt: false };

function whole(value: unknown): number | undefined {
  const n = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? Math.round(n) : undefined;
}

/** Unknown things fade away, numbers are placed in the allowed range. */
function cleanRuntime(raw: unknown, basis: Runtime = STANDARD): Runtime {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  let heart = whole(r.herzschlagMin) ?? basis.herzschlagMin;
  if (heart !== 0) heart = Math.min(HEARTBEAT_MAX, Math.max(HEARTBEAT_MIN, heart));
  let idle = whole(r.ruhetaktMin) ?? basis.ruhetaktMin;
  if (idle !== 0) idle = Math.min(IDLE_INTERVAL_MAX, Math.max(heart || HEARTBEAT_MIN, idle));
  const premium = typeof r.premiumErlaubt === "boolean" ? r.premiumErlaubt : basis.premiumErlaubt;
  const change = typeof r.anbieterWechselErlaubt === "boolean" ? r.anbieterWechselErlaubt : basis.anbieterWechselErlaubt;
  return { herzschlagMin: heart, ruhetaktMin: idle, premiumErlaubt: premium, anbieterWechselErlaubt: change };
}

let current: Runtime = STANDARD;
const observer = new Set<() => void>();

function setRuntime(raw: unknown): void {
  const before = current;
  current = Object.freeze(cleanRuntime(raw, STANDARD));
  setEscalationAllowed(current.premiumErlaubt);
  setProviderSwitchAllowed(current.anbieterWechselErlaubt);
  if (before.herzschlagMin !== current.herzschlagMin || before.ruhetaktMin !== current.ruhetaktMin) {
    for (const f of observer) f();
  }
}
function runtimeNow(): Runtime {
  return current;
}
/** Called when heartbeat or rest time changes (autonomy.ts reschedules). */
function atIntervalChange(f: () => void): () => void {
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
function heartbeat(): { minuten: number; quelle: "variable" | "dashboard" } {
  const env = envMin("LUKAS_AUTONOMY_INTERVAL_MIN");
  return env !== undefined ? { minuten: env, quelle: "variable" } : { minuten: current.herzschlagMin, quelle: "dashboard" };
}
/** Rest in minutes, which is just valid. 0 = only on occasion. */
function idleInterval(): { minuten: number; quelle: "variable" | "dashboard" } {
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
let standSource: () => HeartbeatStand = () => ({ naechster: null, letzter: null });
function reportHeartbeatSource(f: () => HeartbeatStand): void { standSource = f; }

function runtimeOverview() {
  const stand = standSource();
  return {
    betrieb: current,
    herzschlag: heartbeat(),
    ruhetakt: idleInterval(),
    premiumKandidaten: premiumCandidatesNow(),
    modellWechsel: modelSwitchLog().slice(0, 20),
    naechsterHerzschlag: stand.naechster,
    letzterLauf: stand.letzter,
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
