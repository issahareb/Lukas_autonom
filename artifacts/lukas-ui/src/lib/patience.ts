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
export const PATIENCE_MS = 90_000;

export type WaitingStep = {
  /** Date until which further requests are made. */
  frist: number;
  /** Give up and show the error. */
  aufgeben: boolean;
};

/**
 * Poll for ongoing work and extend the deadline on each sign of life.
 * @param now Current time in milliseconds
 * @param running Whether the server is still processing the turn
 * @param deadline Previous deadline
 * @param patienceMs Extra time after each acknowledgement
 */
export function waitStep(
  now: number,
  running: boolean,
  deadline: number,
  patienceMs: number = PATIENCE_MS,
): WaitingStep {
  // A sign of life resets the deadline — so it can never expire as long as he works, no matter how
  // long the train takes.
  const newDeadline = running ? now + patienceMs : deadline;
  return { frist: newDeadline, aufgeben: now > newDeadline };
}

// Preserve the existing module API for consumers.
export { PATIENCE_MS as GEDULD_MS };
export type { WaitingStep as Warteschritt };
export { waitStep as warteSchritt };
