// SPDX-License-Identifier: AGPL-3.0-only
// Read-only survey. Emit positions, counts and declaration names, never UI copy.
// For sandboxes without child processes, pipe git ls-files -co --exclude-standard -z to --stdin.
import ts from "typescript";
import { checkModuleAliases } from "./module-exports.mjs";
import { readLocalizedSource } from "../artifacts/api-server/scripts/localized-source.mjs";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const list = process.argv.includes("--stdin")
  ? readFileSync(0, "utf8")
  : execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], { encoding: "utf8" });
const files = [...new Set(list.split("\0").filter(Boolean))].sort();
assert.ok(files.length && files.every(file => !file.startsWith("/") && !file.split("/").includes("..")));
const german = /[äöüß]|\b(?:und|der|das|die|dem|den|mit|bei|nicht|wird|fuer|keine?|ein[es]?|sich|auf|wenn|oder)\b/i;
const domain = /Werkzeug|Verbrauch|Auftrag|Aufruf|Betreiber|Nutzer|Antwort|Nachricht|Aufgabe|Ergebnis|Gedanke|Freigabe|Schleife|Zugriff|Eingabe|Ausgabe|sperre|Ged[aä]chtnis|[äöüß]|(?:^|_)(?:merke|lies|speicher|pruefe|waehle|erstelle|ermittle|starte|lade|schreibe|setze|zeige|bearbeite|loesche)[A-Z_]/;
const dict = new Map(), locations = [], docs = [], names = [], comments = [], calls = [];
const vars = s => (s.match(/\{\w+\}/g) ?? []).sort();
const production = {
  files: 0, declarations: 0, candidateDeclarations: 0,
  commentLines: 0, candidateCommentLines: 0, filesWithCandidateComments: 0,
};
const ui = { dynamicCalls: 0, literalJSX: 0, candidateGermanJSX: 0, candidateGermanAttributes: 0 };
const untranslated = [];
const apiErrors = [], aliases = new Map();
const moduleAliases = { count: 0, missing: [] };
const visibleAttributes = /^(?:aria-label|aria-roledescription|title|placeholder|alt|heading|subtitle|unterzeile|label|titel|was|hinweis)$/;
// These are deliberately displayed in their original language.
const namesOfLanguages = new Set(["Deutsch", "English", "Sprache / Language"]);
for (const file of files) {
  if (!/\.(?:[cm]?[jt]sx?|md|sh|py|sql|ya?ml|css|html|txt|toml|json)$/.test(file)) continue;
  // Resolve localized server messages before checking API error coverage.
  // Otherwise moving a literal into the catalog removes it from the audit.
  const text = file.startsWith("artifacts/api-server/src/routes/") && file.endsWith(".ts")
    ? readLocalizedSource(file) : readFileSync(file, "utf8");
  const lines = text.split("\n");
  const loc = { file, lines: lines.length, germanLines: lines.filter(l => german.test(l)).length };
  locations.push(loc);
  if (file.endsWith(".md")) { docs.push(loc); continue; }
  if (!/\.[cm]?[jt]sx?$/.test(file)) {
    lines.forEach((s, i) => {
      if (/^\s*(#|--|\/\/|\/\*|\*|<!--)/.test(s) && german.test(s)) comments.push([file, i + 1]);
    });
    continue;
  }
  // Denominators cover the three main application trees. Tests, generated
  // clients, fixtures, SQL and scripts are intentionally outside these counts.
  const source = /^(?:artifacts\/(?:api-server|lukas-ui)|lib\/lukas-core)\/src\//.test(file)
    && !/(?:\/(?:__tests__|tests|fixtures|generated)\/|\.(?:d|test|spec)\.[cm]?[jt]sx?$)/.test(file);
  const dashboard = file.startsWith("artifacts/lukas-ui/");
  if (source) production.files++;
  const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  // Dedicated migration shims re-export the old surface by design.
  if ((source || file.startsWith("services/enterprise/runtime/")) && !file.endsWith("-compat.ts")) {
    const audit = checkModuleAliases(ast);
    moduleAliases.count += audit.count;
    for (const { local, alias } of audit.missing) moduleAliases.missing.push([file, local, alias]);
  }
  function visit(n) {
    const line = () => ast.getLineAndCharacterOfPosition(n.getStart(ast)).line + 1;
    if (file.endsWith("/i18n-en.ts") && ts.isPropertyAssignment(n) && ts.isStringLiteral(n.name) && ts.isStringLiteral(n.initializer)) {
      const key = n.name.text, translation = n.initializer.text;
      assert.deepEqual(vars(key), vars(translation), file + ":" + line() + " placeholders");
      assert.ok(translation.trim().length && !dict.has(key), file + ":" + line() + " empty or duplicate entry");
      dict.set(key, translation);
    }
    if (file.endsWith("/lib/api-message.ts") && ts.isArrayLiteralExpression(n) &&
        n.elements.length === 2 && n.elements.every(ts.isStringLiteralLike)) {
      const [wire, germanKey] = n.elements;
      assert(!aliases.has(wire.text), file + ":" + line() + " duplicate API error");
      aliases.set(wire.text, germanKey.text);
    }
    if (file.startsWith("artifacts/api-server/src/routes/") && source && ts.isPropertyAssignment(n) &&
        ts.isIdentifier(n.name) && ["error", "detail"].includes(n.name.text) &&
        ts.isStringLiteralLike(n.initializer) && !/^[a-z_]+$/.test(n.initializer.text)) {
      apiErrors.push([file, line(), n.initializer.text]);
    }
    if (dashboard && ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ["t","translate"].includes(n.expression.text) && n.arguments[0]) {
      if (ts.isStringLiteralLike(n.arguments[0])) calls.push([file, line(), n.arguments[0].text]);
      else if (source) ui.dynamicCalls++;
    }
    if (dashboard && source && ts.isJsxText(n) && /\p{L}/u.test(n.text)) {
      ui.literalJSX++;
      if (german.test(n.text) && !namesOfLanguages.has(n.text.trim())) {
        ui.candidateGermanJSX++;
        untranslated.push([file, line()]);
      }
    }
    if (dashboard && source && ts.isJsxAttribute(n) && visibleAttributes.test(n.name.getText()) &&
        n.initializer && ts.isStringLiteral(n.initializer) && german.test(n.initializer.text) &&
        !namesOfLanguages.has(n.initializer.text)) {
      ui.candidateGermanAttributes++;
      untranslated.push([file, line()]);
    }
    if (ts.isIdentifier(n) && n.parent.name === n &&
       (ts.isVariableDeclaration(n.parent) || ts.isFunctionDeclaration(n.parent) || ts.isClassDeclaration(n.parent) ||
        ts.isMethodDeclaration(n.parent) || ts.isTypeAliasDeclaration(n.parent))) {
      if (source) production.declarations++;
      if (domain.test(n.text)) {
        names.push([file, line(), n.text]);
        if (source) production.candidateDeclarations++;
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(ast);
  let candidate = false;
  lines.forEach((s, i) => {
    if (!/^\s*(\/\/|\/\*|\*)/.test(s)) return;
    if (source && /\p{L}/u.test(s)) production.commentLines++;
    if (german.test(s)) {
      comments.push([file, i + 1]);
      if (source) { production.candidateCommentLines++; candidate = true; }
    }
  });
  if (candidate) production.filesWithCandidateComments++;
}
const sourceKeys = new Set(dict.keys());
for (const [original, english] of dict) {
  if (english === original) continue;
  let key = english;
  let variant = 1;
  while (sourceKeys.has(key)) key = english + " #" + ++variant;
  sourceKeys.add(key);
}
const missing = calls.filter(([, , key]) => !sourceKeys.has(key)).map(([file, n]) => [file, n]);
for (const [file, line, wire] of apiErrors) {
  if (!dict.has(aliases.get(wire) ?? wire)) missing.push([file, line]);
}
assert.ok(dict.size > 0 && calls.length > 0 && apiErrors.length > 0);
const summary = {
  files: files.length, textFiles: locations.length, docs: docs.length, comments: comments.length,
  identifiers: names.length, englishKeys: dict.size, staticCalls: calls.length,
  distinctStaticKeys: new Set(calls.map(c => c[2])).size,
  distinctRouteErrors: new Set(apiErrors.map(c => c[2])).size, missing: missing.length,
};
console.log(JSON.stringify({ summary, production, ui, moduleAliases, docs, comments, names, missing, untranslated, locations }, null, 1));
if (process.argv.includes("--check") && (missing.length || untranslated.length)) {
  console.error("Missing translations or untranslated interface text", [...missing, ...untranslated].slice(0, 30));
  process.exitCode = 1;
}
if (process.argv.includes("--check") && moduleAliases.missing.length) {
  console.error("Missing direct module exports", moduleAliases.missing.slice(0, 30));
  process.exitCode = 1;
}
