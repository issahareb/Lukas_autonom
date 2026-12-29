// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
/** JSON.parse keeps only the last duplicate key. Reject ambiguous tool inputs
 * and artifacts before they can be used. Never include source text in errors. */
export function parseStrictJson(source) {
    let parsed;
    try {
        parsed = JSON.parse(source);
    }
    catch {
        throw Error("Invalid JSON");
    }
    // Syntax is already validated. Consume whole string tokens, including
    // escaped quotes, so punctuation inside strings never changes scope.
    const scopes = [];
    for (const [token] of source.matchAll(/"(?:[^"\\]|\\.)*"(?:\s*:)?|[{}]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
        if (token === "{")
            scopes.push(new Set());
        else if (token === "}")
            scopes.pop();
        else if (token.endsWith(":")) {
            const keys = scopes[scopes.length - 1];
            const key = JSON.parse(token.slice(0, -1));
            if (keys.has(key))
                throw Error("Duplicate JSON key");
            keys.add(key);
        }
        else if (token[0] !== '"' && !Number.isFinite(Number(token))) {
            throw Error("Non-finite JSON number");
        }
    }
    return parsed;
}
export function toolArguments(source) {
    try {
        const value = parseStrictJson(source);
        if (value && typeof value === "object" && !Array.isArray(value))
            return value;
    }
    catch { /* Treat malformed arguments as a failed call, without echoing input. */ }
    return undefined;
}
