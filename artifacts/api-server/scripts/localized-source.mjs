// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Static safety checks inspect individual call sites. Resolve only messages actually
// used there, so an unused translation cannot satisfy a policy or provenance test.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const catalogs = new Map();
const parse = (path, code) => ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true);

function catalog(path) {
  if (catalogs.has(path)) return catalogs.get(path);
  const source = parse(path, readFileSync(path, "utf8"));
  const areas = new Map();
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      let object = declaration.initializer;
      while (ts.isAsExpression(object) || ts.isSatisfiesExpression(object)) object = object.expression;
      const entries = new Map();
      for (const entry of object.properties) entries.set(entry.name.text, entry.initializer);
      areas.set(declaration.name.text, entries);
    }
  }
  catalogs.set(path, areas);
  return areas;
}

export function readLocalizedSource(input) {
  const path = input instanceof URL ? fileURLToPath(input) : input;
  const code = readFileSync(path, "utf8");
  if (!code.includes("as localizedCopy")) return code;
  const source = parse(path, code);
  let importRange;
  let entries;
  for (const item of source.statements) {
    if (!ts.isImportDeclaration(item)) continue;
    const binding = item.importClause?.namedBindings?.elements?.find(e => e.name.text === "localizedCopy");
    if (!binding) continue;
    const file = item.moduleSpecifier.text.replace(/\.ts$/, "") + ".ts";
    entries = catalog(resolve(dirname(path), file)).get(binding.propertyName.text);
    importRange = [item.getStart(), item.end];
  }
  if (!entries || !importRange) throw new Error("Unresolved localized import in " + path);

  // Expand nested substitutions in the argument itself. Applying two edits
  // to overlapping ranges would silently discard the inner substitution.
  function render(node) {
    const replacements = [];
    function visit(node) {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
          node.expression.expression.getText() === "localizedCopy") {
        visit(node.expression);
        return;
      }
      if (ts.isPropertyAccessExpression(node) && node.expression.getText() === "localizedCopy") {
        const entry = entries.get(node.name.text);
        if (!entry) throw new Error("Missing message for " + node.getText());
        if (ts.isStringLiteral(entry)) {
          replacements.push([node.getStart(), node.end, entry.getText()]);
        } else {
          const call = node.parent;
          if (!ts.isCallExpression(call) || call.arguments.length !== entry.parameters.length)
            throw new Error("Wrong arguments for " + node.getText());
          const value = entry.body.getText().replace(/\$\{value(\d+)\}/g, (_, i) => {
            const arg = call.arguments[Number(i)];
            const rendered = render(arg);
            return ts.isTemplateExpression(arg) ? rendered.slice(1, -1) : "\${" + rendered + "}";
          });
          replacements.push([call.getStart(), call.end, value]);
        }
        return;
      }
      ts.forEachChild(node, visit);
    }
    visit(node);
    const start = node === source ? 0 : node.getStart();
    let result = node === source ? code : node.getText();
    for (const [a, b, text] of replacements.reverse()) {
      result = result.slice(0, a - start) + text + result.slice(b - start);
    }
    return result;
  }

  const expanded = render(source);
  return expanded.slice(0, importRange[0]) + expanded.slice(importRange[1]);
}
