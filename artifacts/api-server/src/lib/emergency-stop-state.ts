// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Emergency stop and start-up lock, without database dependency. Separate from lib/emergency-stop.ts so
 * that any location that only needs to QUESTION (tool gate, background workers, recalls) runs
 * without database and can be built in isolation in tests. The emergency stop is only written by
 * lib/emergency-stop.ts, which loads it from the database and holds it there.
 */
let emergencyStop: { aktiv: boolean; grund: string } = { aktiv: false, grund: "" };
let startupLock: string | null = null;

function emergencyStopActive(): boolean { return emergencyStop.aktiv; }
function emergencyStopReason(): string { return emergencyStop.grund; }
function setEmergencyStopState(active: boolean, reason = ""): void { emergencyStop = { aktiv: active, grund: active ? reason : "" }; }

/** A start test has failed: self-started work is missing, chat and telephone continue to run. */
function lockAutoStart(reason: string): void { startupLock = reason; }
function startupLockReason(): string | null { return startupLock; }

/** Can Luke start something on his own? */
function autoStartBlocked(): boolean { return emergencyStop.aktiv || startupLock !== null; }

function emergencyStopNotice(tool: string): string {
  return `NOT-STOPP AKTIV: "${tool}" wurde nicht ausgefuehrt. {{BETREIBER}} hat alle Aktionen mit Wirkung angehalten` +
    (emergencyStop.grund ? ` (Grund: ${emergencyStop.grund.slice(0, 200)})` : "") +
    ". Lesen geht weiter. Sag ehrlich, dass die Aktion nicht passiert ist, und versuche keinen Umweg.";
}

// Preserve the existing module API for consumers.
export { emergencyStopActive as notstoppAktiv };
export { emergencyStopReason as notstoppGrund };
export { setEmergencyStopState as setzeNotstoppZustand };
export { lockAutoStart as sperreSelbststart };
export { startupLockReason as startsperreGrund };
export { autoStartBlocked as selbststartGesperrt };
export { emergencyStopNotice as notstoppMeldung };
