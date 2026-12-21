// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libOutageMessages as localizedCopy } from "../locales/de";
/*
 * If a whole area is dead, don't run against it forty times. THE APPLICATION: the droplet was
 * unreachable. Every attempt to reach him ran twenty seconds into time — and Lukas kept trying:
 * browse_page, then browser_do, then execute_command, in the next autonomous round from the front.
 * All three of them run the same SSH path, all three failed at the same point, and the price of that
 * is not just in time, but every failed call comes back as a tool result, goes into the next model
 * call and gets paid there. Forty misses in a train are forty laps of context — and the autonomous
 * run keeps starting again, and what that's here is, a switch that flips after two misses in
 * succession, and then the diagnosis comes back IMMEDIATELY without anyone else trying. After the
 * cooling time, one of them is let through again — if it works, the switch is back. TWO lapses, not
 * one: an individual can be a net-hawker. A failure is a state of minutes, no knowledge. After a
 * restart, it should start again without prejudice — and a restart is the kind of event that may
 * have changed.
 */
import { logger } from "./logger";

/** After how many failures in succession will be closed. */
const THRESHOLD = Number(process.env.LUKAS_AUSFALL_SCHWELLE ?? 2);

/** How long will it last before it is allowed to pass through again? */
const COOLDOWN_MS = Number(process.env.LUKAS_AUSFALL_ABKUEHLUNG_MIN ?? 5) * 60 * 1000;

type State = {
  fehlschlaege: number;
  offenBis: number;
  grund: string;
};

const areas = new Map<string, State>();

/**
 * Is the area just known to have failed? Returns the reason, not just a yes — the caller is supposed
 * to be able to pass the same sentence that the real failure would have produced. A "just
 * unavailable" without reason would be for Lukas a new kind of Raetsel instead of a saving.
 */
export function unavailable(area: string, nowValue = Date.now()): string | null {
  const z = areas.get(area);
  if (!z || z.fehlschlaege < THRESHOLD) return null;
  if (nowValue >= z.offenBis) {
    /*
     * The counter stops — if the attempt is made, the success() is bare; if it fails, then the
     * failure() pushes the window further, so that the counter does not try again on every call, but
     * once per cooling time.
     */
    return null;
  }
  const restSeconds = Math.ceil((z.offenBis - nowValue) / 1000);
  return (
    localizedCopy.unavailableStoredDiagnosisLastAttemptWas(`${z.grund}`) +
    localizedCopy.unavailableNotOnlyReconnectedBecauseSame(`${z.fehlschlaege}`) +
    localizedCopy.unavailableSecondsTriedAgain(`${restSeconds}`) +
    localizedCopy.unavailableThereNothingCallAgainNot +
    `denselben Weg nimmt.)`
  );
}

export function recordOutage(area: string, reason: string, nowValue = Date.now()): void {
  const z = areas.get(area) ?? { fehlschlaege: 0, offenBis: 0, grund: "" };
  z.fehlschlaege++;
  z.grund = reason;
  z.offenBis = nowValue + COOLDOWN_MS;
  areas.set(area, z);

  if (z.fehlschlaege === THRESHOLD) {
    logger.warn(
      { bereich: area, fehlschlaege: z.fehlschlaege },
      "Area marked as failed — further attempts abbreviated",
    );
  }
}

export function recordSuccess(area: string): void {
  const z = areas.get(area);
  if (!z) return;
  if (z.fehlschlaege >= THRESHOLD) {
    logger.info({ bereich: area }, "The area answers again");
  }
  areas.delete(area);
}

/** For tests and for the diagnostic view. */
export function outageState(): Array<{ bereich: string; fehlschlaege: number; grund: string }> {
  return [...areas.entries()].map(([area, z]) => ({
    bereich: area,
    fehlschlaege: z.fehlschlaege,
    grund: z.grund,
  }));
}

export function resetOutages(): void {
  areas.clear();
}

// Preserve the existing module API for consumers.
export { unavailable as ausgefallen };
export { recordOutage as merkeAusfall };
export { recordSuccess as merkeErfolg };
export { outageState as ausfallStand };
export { resetOutages as ausfaelleZuruecksetzen };
