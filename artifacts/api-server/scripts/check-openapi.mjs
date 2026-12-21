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
const UNDOCUMENTED_EXPECTED = 0;

const ROOT = new URL("..", import.meta.url).pathname;
const ROUTES_DIR = join(ROOT, "src/routes");
const SPEC = join(ROOT, "../../lib/api-spec/openapi.yaml");

const METHODS = ["get", "post", "put", "patch", "delete"];

let errorValue = 0;
const check = (condition, text) => {
  if (!condition) {
    console.error("FEHLER — " + text);
    errorValue++;
  }
};

/*
 * A path where the name of the parameter no longer matters. The spec writes `/lukas/goals/{id}`,
 * Express writes /lukaS/goals /:id`. If the names were part of the comparison, a renamed parameter
 * was reported as a missing route — a false alarm that makes the check unreliable.
 */
function normalize(path) {
  return path.replace(/\{[^}]+\}/g, "{}").replace(/:[^/]+/g, "{}");
}

/*
 * Read the spec. After being calibrated instead of using a YAML packet, paths are at level 2 (`
 * /lukas/goals:`), their methods are at level 4 (`get:`).
 */
function specOperations() {
  const lines = readFileSync(SPEC, "utf8").split("\n");
  const operations = new Set();
  let inPaths = false;
  let path = null;

  for (const line of lines) {
    if (/^paths:/.test(line)) {
      inPaths = true;
      continue;
    }
    if (!inPaths) continue;
    // A key on the far left ends the paths block.
    if (/^[a-zA-Z]/.test(line)) break;

    const pathHits = line.match(/^ {2}(\/\S*):\s*$/);
    if (pathHits) {
      path = pathHits[1];
      continue;
    }
    const methodHits = line.match(/^ {4}([a-z]+):\s*$/);
    if (methodHits && path && METHODS.includes(methodHits[1])) {
      operations.add(`${methodHits[1]} ${normalize(path)}`);
    }
  }
  return operations;
}

/*
 * Read the server's routes. Line comments are removed beforehand: a commented router.get(...) line
 * is not a route, but would otherwise be counted as one and the ratchet rot.
 */
function serverOperations() {
  const operations = new Set();
  for (const file of readdirSync(ROUTES_DIR).filter((d) => d.endsWith(".ts"))) {
    const source = readFileSync(join(ROUTES_DIR, file), "utf8").replace(/^\s*\/\/.*$/gm, "");
    const muster = new RegExp(`(?:router|phoneWebhookRouter)\\.(${METHODS.join("|")})\\(\\s*"([^"]+)"`, "g");
    for (const hits of source.matchAll(muster)) {
      operations.add(`${hits[1]} ${normalize(hits[2])}`);
    }
  }
  return operations;
}

const spec = specOperations();
const server = serverOperations();

// Without a find, the reader isn't right, not the server. Otherwise, the check would go through the
// check because it didn't find anything — the most dangerous kind of error.
check(spec.size > 0, "keine einzige Operation in openapi.yaml gelesen — der Spec-Leser ist kaputt");
check(server.size > 0, "keine einzige Route in src/routes gelesen — der Routen-Leser ist kaputt");

// Direction 1: the spec promises something the server does not have
const promised = [...spec].filter((op) => !server.has(op)).sort();
for (const op of promised) {
  console.error(`FEHLER — openapi.yaml beschreibt "${op}", der Server hat diese Route nicht.`);
}
errorValue += promised.length;

// direction 2: the ratchet
const undocumented = [...server].filter((op) => !spec.has(op)).sort();

if (undocumented.length > UNDOCUMENTED_EXPECTED) {
  console.error(
    `FEHLER — ${undocumented.length} undokumentierte Routen, erwartet waren hoechstens ` +
      `${UNDOCUMENTED_EXPECTED}. Neue Routen gehoeren in lib/api-spec/openapi.yaml. ` +
      `Soll die Route bewusst undokumentiert bleiben, erhoehe UNDOKUMENTIERT_ERWARTET ` +
      `in dieser Datei — mit Begruendung im Commit.`,
  );
  for (const op of undocumented.slice(0, 100)) console.error(`    ${op}`);
  errorValue++;
} else if (undocumented.length < UNDOCUMENTED_EXPECTED) {
  console.error(
    `FEHLER — nur noch ${undocumented.length} undokumentierte Routen (erwartet ` +
      `${UNDOCUMENTED_EXPECTED}). Das ist gut: setze UNDOKUMENTIERT_ERWARTET in dieser ` +
      `Datei auf ${undocumented.length}, damit die Ratsche den neuen Stand bewacht.`,
  );
  errorValue++;
}

if (errorValue > 0) process.exit(1);
console.log(
  `OK — OpenAPI: ${spec.size} Operationen in der Spec, alle im Server vorhanden; ` +
    `${undocumented.length} Routen bewusst undokumentiert.`,
);
