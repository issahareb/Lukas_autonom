// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/** JSON.parse keeps only the last duplicate key. Reject ambiguous tool inputs
 * and artifacts before they can be used. Never include source text in errors. */
export function parseStrictJson(source: string): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw Error("Invalid JSON");
  }
  // Syntax is already validated. Consume whole string tokens, including
  // escaped quotes, so punctuation inside strings never changes scope.
  const scopes: Set<string>[] = [];
  for (const [token] of source.matchAll(/"(?:[^"\\]|\\.)*"(?:\s*:)?|[{}]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
    if (token === "{") scopes.push(new Set());
    else if (token === "}") scopes.pop();
    else if (token.endsWith(":")) {
      const keys = scopes[scopes.length - 1]!;
      const key: string = JSON.parse(token.slice(0, -1));
      if (keys.has(key)) throw Error("Duplicate JSON key");
      keys.add(key);
    } else if (token[0] !== '"' && !Number.isFinite(Number(token))) {
      throw Error("Non-finite JSON number");
    }
  }
  return parsed;
}

export function toolArguments(source: string): Record<string, unknown> | undefined {
  try {
    const value = parseStrictJson(source);
    if (value && typeof value === "object" && !Array.isArray(value))
      return value as Record<string, unknown>;
  } catch { /* Treat malformed arguments as a failed call, without echoing input. */ }
  return undefined;
}
