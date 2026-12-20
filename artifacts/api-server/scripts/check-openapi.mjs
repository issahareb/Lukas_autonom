// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check that the OpenAPI specification and the server are not contradictory — and that the distance
 * between the two is not wagging. ANLASS. The spec describes part of the routes, the server has
 * more. There's nothing wrong with that: not every route needs a typed client, but NOTHING forced
 * the match — neither a test nor a CI. A spec that no one checks drifts off, and you notice it at
 * the point where a generated client reaches into the void. TWO DIRECTIVES NOT EQUAL: 1. This is the
 * bad direction: from `openapi.yaml`, the typed client is generated that the dashboard pages use. If
 * there is a route that the server does not have, the surface compiles error-free and runs to 404.
 * The server has something that the spec doesn't know, which is just undocumented — unscooked, but
 * it doesn't break anything. A hard mistake here would be pointless: there are dozens of them right
 * now, the check would be red from the first minute and would be turned off instead of being
 * noticed. HERE A COUNCIL. For direction 2 there is a number at the bottom: there are so many
 * undocumented routes. If there is MORE, the check turns red — the gap must not grow with each new
 * route. If it gets fewer, the check also turns red and demands to lower the number. Otherwise the
 * ratchet rots down and guards nothing at some point. NO HAPPENESS. Intentionally no YAML package
 * and no esbuild: the check reads both sides as text. An examination that needs a build itself does
 * not run in doubt.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/*
 * This number is a debt, not a destination, and if you take a route into the Spec, you lower it, and
 * if it adds a new route without a Spec, it has to be raised consciously — and that conscious step
 * is the purpose.
 */
const UNDOKUMENTIERT_ERWARTET = 0;

const WURZEL = new URL("..", import.meta.url).pathname;
const ROUTEN_DIR = join(WURZEL, "src/routes");
const SPEC = join(WURZEL, "../../lib/api-spec/openapi.yaml");

const METHODEN = ["get", "post", "put", "patch", "delete"];

let fehler = 0;
const pruefe = (bedingung, text) => {
  if (!bedingung) {
    console.error("FEHLER — " + text);
    fehler++;
  }
};

/*
 * A path where the name of the parameter no longer matters. The spec writes `/lukas/goals/{id}`,
 * Express writes /lukaS/goals /:id`. If the names were part of the comparison, a renamed parameter
 * was reported as a missing route — a false alarm that makes the check unreliable.
 */
function normalisiere(pfad) {
  return pfad.replace(/\{[^}]+\}/g, "{}").replace(/:[^/]+/g, "{}");
}

/*
 * Read the spec. After being calibrated instead of using a YAML packet, paths are at level 2 (`
 * /lukas/goals:`), their methods are at level 4 (`get:`).
 */
function specOperationen() {
  const zeilen = readFileSync(SPEC, "utf8").split("\n");
  const operationen = new Set();
  let inPaths = false;
  let pfad = null;

  for (const zeile of zeilen) {
    if (/^paths:/.test(zeile)) {
      inPaths = true;
      continue;
    }
    if (!inPaths) continue;
    // A key on the far left ends the paths block.
    if (/^[a-zA-Z]/.test(zeile)) break;

    const pfadTreffer = zeile.match(/^ {2}(\/\S*):\s*$/);
    if (pfadTreffer) {
      pfad = pfadTreffer[1];
      continue;
    }
    const methodeTreffer = zeile.match(/^ {4}([a-z]+):\s*$/);
    if (methodeTreffer && pfad && METHODEN.includes(methodeTreffer[1])) {
      operationen.add(`${methodeTreffer[1]} ${normalisiere(pfad)}`);
    }
  }
  return operationen;
}

/*
 * Read the server's routes. Line comments are removed beforehand: a commented router.get(...) line
 * is not a route, but would otherwise be counted as one and the ratchet rot.
 */
function serverOperationen() {
  const operationen = new Set();
  for (const datei of readdirSync(ROUTEN_DIR).filter((d) => d.endsWith(".ts"))) {
    const quelle = readFileSync(join(ROUTEN_DIR, datei), "utf8").replace(/^\s*\/\/.*$/gm, "");
    const muster = new RegExp(`router\\.(${METHODEN.join("|")})\\(\\s*"([^"]+)"`, "g");
    for (const treffer of quelle.matchAll(muster)) {
      operationen.add(`${treffer[1]} ${normalisiere(treffer[2])}`);
    }
  }
  return operationen;
}

const spec = specOperationen();
const server = serverOperationen();

// Without a find, the reader isn't right, not the server. Otherwise, the check would go through the
// check because it didn't find anything — the most dangerous kind of error.
pruefe(spec.size > 0, "keine einzige Operation in openapi.yaml gelesen — der Spec-Leser ist kaputt");
pruefe(server.size > 0, "keine einzige Route in src/routes gelesen — der Routen-Leser ist kaputt");

// Direction 1: the spec promises something the server does not have
const versprochen = [...spec].filter((op) => !server.has(op)).sort();
for (const op of versprochen) {
  console.error(`FEHLER — openapi.yaml beschreibt "${op}", der Server hat diese Route nicht.`);
}
fehler += versprochen.length;

// direction 2: the ratchet • • Edelstein —
const undokumentiert = [...server].filter((op) => !spec.has(op)).sort();

if (undokumentiert.length > UNDOKUMENTIERT_ERWARTET) {
  console.error(
    `FEHLER — ${undokumentiert.length} undokumentierte Routen, erwartet waren hoechstens ` +
      `${UNDOKUMENTIERT_ERWARTET}. Neue Routen gehoeren in lib/api-spec/openapi.yaml. ` +
      `Soll die Route bewusst undokumentiert bleiben, erhoehe UNDOKUMENTIERT_ERWARTET ` +
      `in dieser Datei — mit Begruendung im Commit.`,
  );
  for (const op of undokumentiert.slice(0, 100)) console.error(`    ${op}`);
  fehler++;
} else if (undokumentiert.length < UNDOKUMENTIERT_ERWARTET) {
  console.error(
    `FEHLER — nur noch ${undokumentiert.length} undokumentierte Routen (erwartet ` +
      `${UNDOKUMENTIERT_ERWARTET}). Das ist gut: setze UNDOKUMENTIERT_ERWARTET in dieser ` +
      `Datei auf ${undokumentiert.length}, damit die Ratsche den neuen Stand bewacht.`,
  );
  fehler++;
}

if (fehler > 0) process.exit(1);
console.log(
  `OK — OpenAPI: ${spec.size} Operationen in der Spec, alle im Server vorhanden; ` +
    `${undokumentiert.length} Routen bewusst undokumentiert.`,
);
