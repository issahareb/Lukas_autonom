// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libEmergencyStopStateMessages as localizedCopy } from "../locales/de";
/*
 * Emergency stop and start-up lock, without database dependency. Separate from lib/emergency-stop.ts so
 * that any location that only needs to QUESTION (tool gate, background workers, recalls) runs
 * without database and can be built in isolation in tests. The emergency stop is only written by
 * lib/emergency-stop.ts, which loads it from the database and holds it there.
 */
let emergencyStop: { aktiv: boolean; grund: string } = { aktiv: false, grund: "" };
let startupLock: string | null = null;

export function emergencyStopActive(): boolean { return emergencyStop.aktiv; }
export function emergencyStopReason(): string { return emergencyStop.grund; }
export function setEmergencyStopState(active: boolean, reason = ""): void { emergencyStop = { aktiv: active, grund: active ? reason : "" }; }

/** A start test has failed: self-started work is missing, chat and telephone continue to run. */
export function lockAutoStart(reason: string): void { startupLock = reason; }
export function startupLockReason(): string | null { return startupLock; }

/** Can L.U.K.A.S. start work autonomously? */
export function autoStartBlocked(): boolean { return emergencyStop.aktiv || startupLock !== null; }

export function emergencyStopNotice(tool: string): string {
  return localizedCopy.emergencyStopNoticeNotStopActivivalHasNot(`${tool}`) +
    (emergencyStop.grund ? ` (Grund: ${emergencyStop.grund.slice(0, 200)})` : "") +
    localizedCopy.emergencyStopNoticeReadTellMeHonestlyThat;
}

// Preserve the existing module API for consumers.
export { emergencyStopActive as notstoppAktiv };
export { emergencyStopReason as notstoppGrund };
export { setEmergencyStopState as setzeNotstoppZustand };
export { lockAutoStart as sperreSelbststart };
export { startupLockReason as startsperreGrund };
export { autoStartBlocked as selbststartGesperrt };
export { emergencyStopNotice as notstoppMeldung };
