// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * How long does the surface ask if the line is torn off during a train, the case: changed tab,
 * closed screen, radio gap, the server continues to work and save the answer — the browser just
 * doesn't get any more of it. So he has to ask until the answer is there. Earlier, there was a fixed
 * deadline of two minutes, which was the reason why Lukas "oefter does not answer": a train that
 * reads a dozen files takes longer than two minutes. The surface gave up while he was still working,
 * and the answer went unnoticed in the database, and now it is not the clock that decides, but the
 * server: as long as he reports that the train is running, the deadline is extended again and again.
 * Only when it reports "finished" and still nothing arrives, it expires - then something is really
 * broken and giving up the right answer. Own file without React, so that this decision is testable
 * for itself (see scripts/check-patience.mjs).
 */

/** This is how long the last reported work is still in demand. */
export const GEDULD_MS = 90_000;

export type Warteschritt = {
  /** Date until which further requests are made. */
  frist: number;
  /** Give up and show the error. */
  aufgeben: boolean;
};

/**
 * Ein Takt des Nachfragens.
 *
 * @param jetzt     aktuelle Zeit in ms
 * @param laeuft    was der Server ueber diesen Zug sagt
 * @param frist     die bisherige Frist
 * @param geduldMs  Zugabe nach jedem Lebenszeichen
 */
export function warteSchritt(
  jetzt: number,
  laeuft: boolean,
  frist: number,
  geduldMs: number = GEDULD_MS,
): Warteschritt {
  // A sign of life resets the deadline — so it can never expire as long as he works, no matter how
  // long the train takes.
  const neueFrist = laeuft ? jetzt + geduldMs : frist;
  return { frist: neueFrist, aufgeben: jetzt > neueFrist };
}
