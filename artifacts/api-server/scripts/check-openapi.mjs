// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/** Compare literal Express routes and OpenAPI operations, including the
 * separately mounted phone webhook router. Do not execute server modules. */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { load, JSON_SCHEMA } from "js-yaml";
import ts from "typescript";

const root = fileURLToPath(new URL("..", import.meta.url));
const methods = new Set([
  "get",
  "post",
  "patch",
  "put",
  "delete",
  "options",
  "head",
  "trace",
]);
const normalize = (path) =>
  path.replace(/\{[^}]+\}/g, "{}").replace(/:[^/]+/g, "{}");

function add(operations, method, path, source) {
  const operation = method + " " + normalize(path);
  assert(
    !operations.has(operation),
    `Duplicate operation in ${source}: ${operation}`,
  );
  operations.add(operation);
}

function specOperations(source) {
  const spec = load(source, { schema: JSON_SCHEMA });
  const result = new Set();
  const ids = new Set();
  for (const [path, entry] of Object.entries(spec.paths)) {
    if (!path.startsWith("/")) continue;
    for (const method of Object.keys(entry)) {
      if (!methods.has(method)) continue;
      const id = entry[method].operationId;
      assert(
        typeof id === "string" && id && !ids.has(id),
        `Missing or repeated operation ID at ${method} ${path}`,
      );
      ids.add(id);
      add(result, method, path, "openapi.yaml");
    }
  }
  return result;
}

function extractRoutes(file, text, result = new Set()) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  assert(!source.parseDiagnostics.length, `Cannot parse ${file}`);
  const routers = new Set(),
    factories = new Set(["Router", "express.Router"]);
  for (const node of source.statements) {
    if (
      !ts.isImportDeclaration(node) ||
      node.moduleSpecifier.text !== "express"
    )
      continue;
    const direct = node.importClause?.name;
    if (direct) factories.add(direct.text + ".Router");
    const imports = node.importClause?.namedBindings;
    if (imports && ts.isNamedImports(imports))
      for (const item of imports.elements) {
        if ((item.propertyName ?? item.name).text === "Router")
          factories.add(item.name.text);
      }
  }
  function visit(node) {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isCallExpression(node.initializer) &&
      factories.has(node.initializer.expression.getText())
    ) {
      routers.add(node.name.text);
    }
    if (
      ts.isCallExpression(node) &&
      ts.isElementAccessExpression(node.expression) &&
      routers.has(node.expression.expression.getText())
    )
      assert.fail(`Review dynamic method in ${file}`);
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      routers.has(node.expression.expression.getText())
    ) {
      const method = node.expression.name.text;
      if (
        method === "use" &&
        node.arguments.length === 1 &&
        ts.isIdentifier(node.arguments[0])
      )
        return;
      assert(methods.has(method), `Review router method or prefix in ${file}`);
      assert(
        !ts.isPropertyAccessExpression(node.parent),
        `Review chained route in ${file}`,
      );
      const path = node.arguments[0];
      assert(
        path && ts.isStringLiteralLike(path) && path.text.startsWith("/"),
        `Review dynamic path in ${file}`,
      );
      add(result, method, path.text, file);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return result;
}

function serverOperations() {
  const result = new Set();
  for (const source of ["src/routes", "src/plugins"]) {
    const directory = join(root, source);
    for (const file of readdirSync(directory).filter(name => name.endsWith(".ts"))) {
      extractRoutes(file, readFileSync(join(directory, file), "utf8"), result);
    }
  }
  return result;
}

// Keep the old omissions reproducible without importing or executing a route.
function checkInventoryParser() {
  const code = `import {Router as makeRouter} from "express";
    const callback=makeRouter();
    // callback.get("/not-a-route",handler);
    /* callback.post("/ignored",handler) */
    const example='callback.get("/sample",handler)';
    callback.post('/proposals/:id/revise',handler);
    const extra=express.Router();
    extra.get(\`/brain\`,handler);`;
  const sample = (tail = "") => extractRoutes("fixture.ts", code + tail);
  assert.deepEqual([...sample()], ["post /proposals/{}/revise", "get /brain"]);
  assert.throws(
    () => sample('callback.post("/proposals/:number/revise",handler);'),
    /Duplicate/,
  );
  assert.throws(
    () => sample("callback.post(\`/proposals/${action}\`,handler);"),
    /dynamic path/,
  );
  assert.throws(
    () => sample("callback[method]('/test',handler);"),
    /dynamic method/,
  );
  assert.throws(
    () => sample("callback.get('/test',a).post('/abc',b);"),
    /chained/,
  );
  assert.throws(
    () => sample("callback.route('/conditional').post(handler);"),
    /method/,
  );
  assert.throws(() => sample("callback.use('/prefix',extra);"), /prefix/);
  const row = `paths:
  /a:
    get: {operationId: one}
`;
  assert.throws(
    () => specOperations(row + "    get: {operationId: new}"),
    /duplicated mapping/,
  );
  assert.throws(
    () => specOperations(row + "    post: {operationId: one}"),
    /operation ID/,
  );
  assert.throws(() => specOperations(row + "    post: {}"), /operation ID/);
  assert.deepEqual(
    [...specOperations("paths: {'/a/{id}': {get: {operationId: test}}}")],
    ["get /a/{}"],
  );
}

checkInventoryParser();
const spec = specOperations(
  readFileSync(join(root, "../../lib/api-spec/openapi.yaml"), "utf8"),
);
const server = serverOperations();
assert(spec.size && server.size, "No HTTP operations detected");
assert.deepEqual(
  [...spec].filter((op) => !server.has(op)).sort(),
  [],
  "Documented operations without a route",
);
assert.deepEqual(
  [...server].filter((op) => !spec.has(op)).sort(),
  [],
  "Routes missing from OpenAPI",
);
console.log(
  `OK — OpenAPI covers ${server.size} literal router operations, including provider callbacks.`,
);
