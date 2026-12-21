// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// An English declaration should be importable under its own name. Audit the
// source without running the module, opening a database or loading credentials.
import ts from "typescript";

export function checkModuleAliases(source) {
  const aliases = [];
  const exposed = new Set();
  const key = (from, local, type) => JSON.stringify([from, local, type]);

  for (const statement of source.statements) {
    if (ts.isExportDeclaration(statement)) {
      const clause = statement.exportClause;
      if (!clause || !ts.isNamedExports(clause)) continue;
      const from = statement.moduleSpecifier?.text ?? "";
      if (from && !from.startsWith(".") && !from.startsWith("@workspace/")) continue;
      for (const item of clause.elements) {
        const type = statement.isTypeOnly || item.isTypeOnly;
        const local = (item.propertyName ?? item.name).text;
        const alias = item.name.text;
        if (alias === "default" || local === "default") continue;
        if (local === alias) exposed.add(key(from, local, type));
        else aliases.push({ from, local, alias, type });
      }
      continue;
    }

    const flags = ts.getCombinedModifierFlags(statement);
    if (!(flags & ts.ModifierFlags.Export) || flags & ts.ModifierFlags.Default) continue;
    if (ts.isVariableStatement(statement)) {
      for (const { name } of statement.declarationList.declarations) {
        if (ts.isIdentifier(name)) exposed.add(key("", name.text, false));
      }
    } else if (statement.name && ts.isIdentifier(statement.name)) {
      const type = ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement);
      exposed.add(key("", statement.name.text, type));
    }
  }

  return {
    count: aliases.length,
    missing: aliases.filter(({ from, local, type }) =>
      !exposed.has(key(from, local, false)) && !(type && exposed.has(key(from, local, true)))),
  };
}
