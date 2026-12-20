// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check how long the surface asks when the line is torn off in the middle of the train. reason:
 * Lukas "did not answer oefter" — especially when changing tabs. The reason was not a missing
 * answer, but a fixed deadline of two minutes in the browser. A move that reads a dozen files takes
 * longer, the surface gave up while the server was still working, and the finished response ended up
 * unnoticed in the database. The rule that prevents this is checked here: as long as the server
 * reports that it is working, it is not abandoned – no matter how long it takes.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".geduld-check-"));
const out = join(dir, "geduld.mjs");

await build({
  entryPoints: ["src/lib/patience.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  logLevel: "silent",
});

const { warteSchritt: waitStep, GEDULD_MS: PATIENCE_MS } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let errorValue = 0;
const check = (condition, text) => {
  if (!condition) {
    console.error("FEHLER — " + text);
    errorValue++;
  }
};

const INTERVAL = 4000;

/** Plays the request and reports when was abandoned. */
function play(durationMs, runningUntil) {
  let now = 0;
  let deadline = PATIENCE_MS;
  for (; now <= durationMs; now += INTERVAL) {
    const step = waitStep(now, now < runningUntil, deadline);
    deadline = step.frist;
    if (step.aufgeben) return now;
  }
  return null;
}

// The real error case — ÷ Edelstein Strategie – .
check(
  play(10 * 60_000, 10 * 60_000) === null,
  "Solange der Server arbeitet, darf NIE aufgegeben werden — auch nach zehn Minuten nicht",
);

// Really broken: he doesn’t report work and doesn’t deliver anything
const abandoned = play(10 * 60_000, 0);
check(abandoned !== null, "Meldet der Server keine Arbeit, muss irgendwann aufgegeben werden");
check(
  abandoned >= PATIENCE_MS && abandoned <= PATIENCE_MS + INTERVAL,
  `Aufgeben muss kurz nach der Geduldsfrist passieren, war bei ${abandoned} ms`,
);

// He stops waiting to work — — — After the last sign of life, the full deadline runs again—the
// answer is written only at the end of the turn.
const WORKING_UNTIL = 5 * 60_000;
const afterEnd = play(20 * 60_000, WORKING_UNTIL);
// The last sign of life observed is up to one bar before the actual end—from this the full period
// expires.
const earliest = WORKING_UNTIL - INTERVAL + PATIENCE_MS;
check(
  afterEnd !== null && afterEnd >= earliest,
  `Nach dem letzten Lebenszeichen muss die volle Geduld noch greifen (fruehestens ${earliest}), war ${afterEnd}`,
);
check(
  afterEnd <= WORKING_UNTIL + PATIENCE_MS + INTERVAL,
  `Danach darf es aber auch nicht ewig weiterlaufen, war ${afterEnd}`,
);

// A single sign of life saves the deadline -
const oneHeartbeat = waitStep(500_000, true, 1000);
check(
  oneHeartbeat.aufgeben === false && oneHeartbeat.frist > 500_000,
  "Ein 'ich arbeite noch' muss eine bereits abgelaufene Frist wieder aufheben",
);

if (errorValue > 0) {
  console.error(`\n${errorValue} Fehler in der Warte-Logik.`);
  process.exit(1);
}
console.log("OK — Patience: no giving up while he is working, breaking off only with real silence.");
