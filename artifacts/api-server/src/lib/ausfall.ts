// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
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
const SCHWELLE = Number(process.env.LUKAS_AUSFALL_SCHWELLE ?? 2);

/** How long will it last before it is allowed to pass through again? */
const ABKUEHLUNG_MS = Number(process.env.LUKAS_AUSFALL_ABKUEHLUNG_MIN ?? 5) * 60 * 1000;

type Zustand = {
  fehlschlaege: number;
  offenBis: number;
  grund: string;
};

const bereiche = new Map<string, Zustand>();

/**
 * Is the area just known to have failed? Returns the reason, not just a yes — the caller is supposed
 * to be able to pass the same sentence that the real failure would have produced. A "just
 * unavailable" without reason would be for Lukas a new kind of Raetsel instead of a saving.
 */
export function ausgefallen(bereich: string, jetzt = Date.now()): string | null {
  const z = bereiche.get(bereich);
  if (!z || z.fehlschlaege < SCHWELLE) return null;
  if (jetzt >= z.offenBis) {
    /*
     * The counter stops — if the attempt is made, the success() is bare; if it fails, then the
     * failure() pushes the window further, so that the counter does not try again on every call, but
     * once per cooling time.
     */
    return null;
  }
  const restSek = Math.ceil((z.offenBis - jetzt) / 1000);
  return (
    `${z.grund}\n\n(Das ist die gespeicherte Diagnose vom letzten Versuch — es wurde gar ` +
    `nicht erst wieder verbunden, weil derselbe Weg schon ${z.fehlschlaege} Mal in Folge ` +
    `gescheitert ist. In ${restSek} Sekunden wird es wieder versucht. Bis dahin bringt ` +
    `es nichts, es erneut aufzurufen — auch nicht mit einem anderen Werkzeug, das ` +
    `denselben Weg nimmt.)`
  );
}

export function merkeAusfall(bereich: string, grund: string, jetzt = Date.now()): void {
  const z = bereiche.get(bereich) ?? { fehlschlaege: 0, offenBis: 0, grund: "" };
  z.fehlschlaege++;
  z.grund = grund;
  z.offenBis = jetzt + ABKUEHLUNG_MS;
  bereiche.set(bereich, z);

  if (z.fehlschlaege === SCHWELLE) {
    logger.warn(
      { bereich, fehlschlaege: z.fehlschlaege },
      "Area marked as failed — further attempts abbreviated",
    );
  }
}

export function merkeErfolg(bereich: string): void {
  const z = bereiche.get(bereich);
  if (!z) return;
  if (z.fehlschlaege >= SCHWELLE) {
    logger.info({ bereich }, "The area answers again");
  }
  bereiche.delete(bereich);
}

/** For tests and for the diagnostic view. */
export function ausfallStand(): Array<{ bereich: string; fehlschlaege: number; grund: string }> {
  return [...bereiche.entries()].map(([bereich, z]) => ({
    bereich,
    fehlschlaege: z.fehlschlaege,
    grund: z.grund,
  }));
}

export function ausfaelleZuruecksetzen(): void {
  bereiche.clear();
}
