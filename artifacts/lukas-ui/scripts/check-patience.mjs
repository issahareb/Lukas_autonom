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

const { warteSchritt, GEDULD_MS } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

let fehler = 0;
const pruefe = (bedingung, text) => {
  if (!bedingung) {
    console.error("FEHLER — " + text);
    fehler++;
  }
};

const TAKT = 4000;

/** Plays the request and reports when was abandoned. */
function spiele(dauerMs, laeuftBis) {
  let jetzt = 0;
  let frist = GEDULD_MS;
  for (; jetzt <= dauerMs; jetzt += TAKT) {
    const schritt = warteSchritt(jetzt, jetzt < laeuftBis, frist);
    frist = schritt.frist;
    if (schritt.aufgeben) return jetzt;
  }
  return null;
}

// The real error case — ÷ Edelstein Strategie – .
pruefe(
  spiele(10 * 60_000, 10 * 60_000) === null,
  "Solange der Server arbeitet, darf NIE aufgegeben werden — auch nach zehn Minuten nicht",
);

// Really broken: he doesn’t report work and doesn’t deliver anything
const aufgegeben = spiele(10 * 60_000, 0);
pruefe(aufgegeben !== null, "Meldet der Server keine Arbeit, muss irgendwann aufgegeben werden");
pruefe(
  aufgegeben >= GEDULD_MS && aufgegeben <= GEDULD_MS + TAKT,
  `Aufgeben muss kurz nach der Geduldsfrist passieren, war bei ${aufgegeben} ms`,
);

// He stops waiting to work — — — After the last sign of life, the full deadline runs again—the
// answer is written only at the end of the turn.
const ARBEITET_BIS = 5 * 60_000;
const nachEnde = spiele(20 * 60_000, ARBEITET_BIS);
// The last sign of life observed is up to one bar before the actual end—from this the full period
// expires.
const frueheste = ARBEITET_BIS - TAKT + GEDULD_MS;
pruefe(
  nachEnde !== null && nachEnde >= frueheste,
  `Nach dem letzten Lebenszeichen muss die volle Geduld noch greifen (fruehestens ${frueheste}), war ${nachEnde}`,
);
pruefe(
  nachEnde <= ARBEITET_BIS + GEDULD_MS + TAKT,
  `Danach darf es aber auch nicht ewig weiterlaufen, war ${nachEnde}`,
);

// A single sign of life saves the deadline -
const einLebenszeichen = warteSchritt(500_000, true, 1000);
pruefe(
  einLebenszeichen.aufgeben === false && einLebenszeichen.frist > 500_000,
  "Ein 'ich arbeite noch' muss eine bereits abgelaufene Frist wieder aufheben",
);

if (fehler > 0) {
  console.error(`\n${fehler} Fehler in der Warte-Logik.`);
  process.exit(1);
}
console.log("OK — Patience: no giving up while he is working, breaking off only with real silence.");
