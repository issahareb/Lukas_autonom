// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { agentArgumentSchemaMessages as localizedCopy } from "../locales/de.ts";
/*
 * Check tool arguments against the offered scheme before a tool runs. What the prompt requires
 * ("only the required fields", "identities in identifiers", "only allowed status values"), is
 * enforced here by the code: - fields that the schema does not know, never reach the tool.
 * Exception: the scheme explicitly allows further fields (additionalProperties: true or a scheme for
 * it). - Mandatory fields must be there. - Values with enum mustes come from the list. - Basic types
 * (string, number, integer, boolean, array, object) agree. - Identification fields (..._id, ..._ref,
 * ...Id, ...Ref) with type string do not take names: a value with spaces is there an error ("Max
 * pattern" instead of "EMP020"). The model is supposed to look up the identifier first, checking the
 * top level and a level below it (objects and elements of arrays) that covers the forms of the
 * tools. Errors call field names, never values (which can be confidential).
 */

type Schema = {
  type?: string | string[];
  properties?: Record<string, Schema>;
  required?: string[];
  enum?: unknown[];
  items?: Schema;
  additionalProperties?: boolean | Schema;
};

export type SchemaResult = {
  /** Arguments as it gets the tool (without unknown fields). */
  input: Record<string, unknown>;
  /** Removed unknown fields (path) for the indication to the model. */
  entfernt: string[];
  /** Hard errors: Tool is not running. */
  fehler: string[];
};

const IDENTIFIER = /(_id|_ref|Id|Ref)$/;

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function typeMatches(value: unknown, typeValue: string): boolean {
  switch (typeValue) {
    case "string": return typeof value === "string";
    case "number": return typeof value === "number" && Number.isFinite(value);
    case "integer": return typeof value === "number" && Number.isSafeInteger(value);
    case "boolean": return typeof value === "boolean";
    case "array": return Array.isArray(value);
    case "object": return isObject(value);
    case "null": return value === null;
    default: return true;
  }
}

/*
 * Models often send numbers and truth values as text ("5", "true"). This was previously allowed (the
 * tools convert themselves) and remains so: clear texts are converted instead of rejected.
 */
function convert(value: unknown, types: string[]): unknown {
  if (typeof value !== "string" || types.includes("string")) return value;
  const t = value.trim();
  if ((types.includes("integer") || types.includes("number")) && /^-?\d+(\.\d+)?$/.test(t)) {
    const n = Number(t);
    // A decimal string can round to a different integer before validation.
    // Keep exact, larger identifiers in schemas that explicitly accept strings.
    if (types.includes("number") || (Number.isSafeInteger(n) && !/\.\d*[1-9]/.test(t))) return n;
  }
  if (types.includes("boolean") && (t === "true" || t === "false")) return t === "true";
  return value;
}

function checkValue(path: string, name: string, raw: unknown, schema: Schema, depth: number, e: SchemaResult): unknown {
  const types = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
  const value = convert(raw, types);
  if (types.length && !types.some((t) => typeMatches(value, t))) {
    e.fehler.push(`${path}: erwartet ${types.join(localizedCopy.checkValue)}`);
    return value;
  }
  if (Array.isArray(schema.enum) && schema.enum.length && !schema.enum.some((x) => x === value)) {
    e.fehler.push(localizedCopy.checkValueOnlyAllowedValues(`${path}`, `${schema.enum.map((x) => JSON.stringify(x)).join(", ")}`));
    return value;
  }
  if (IDENTIFIER.test(name) && typeof value === "string" && /\s/.test(value.trim())) {
    e.fehler.push(localizedCopy.checkValueExpectsIdentifierNotNameLook(`${path}`));
    return value;
  }
  if (depth < 2 && isObject(value) && schema.properties) return checkObject(path, value, schema, depth + 1, e);
  if (depth < 2 && Array.isArray(value) && schema.items) {
    return value.map((x, i) => checkValue(`${path}[${i}]`, name, x, schema.items!, depth + 1, e));
  }
  return value;
}

function checkObject(path: string, value: Record<string, unknown>, schema: Schema, depth: number, e: SchemaResult): Record<string, unknown> {
  const props = schema.properties ?? {};
  const pending = schema.additionalProperties === true || isObject(schema.additionalProperties);
  const off: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    const under = path ? `${path}.${k}` : k;
    if (!(k in props)) {
      if (pending) off[k] = v;
      else e.entfernt.push(under);
      continue;
    }
    off[k] = checkValue(under, k, v, props[k], depth, e);
  }
  for (const k of schema.required ?? []) {
    if (!(k in value) || value[k] === undefined) e.fehler.push(localizedCopy.checkObjectMandatoryFieldMissing(`${path ? `${path}.` : ""}`, `${k}`));
  }
  return off;
}

/**
 * Check arguments against a tool's parameter scheme, and without a usable schema (no or empty
 * properties), everything remains as it is.
 */
export function validateArguments(input: Record<string, unknown>, schema: unknown): SchemaResult {
  const e: SchemaResult = { input, entfernt: [], fehler: [] };
  // Empty properties are considered "undescribed" (placeholders, loose foreign schemes), not "no
  // fields allowed".
  if (!isObject(schema) || !isObject(schema.properties) || Object.keys(schema.properties).length === 0) return e;
  e.input = checkObject("", input, schema as Schema, 0, e);
  return e;
}

/** Note text for the model (field names, no values). */
export function schemaHint(e: SchemaResult): string | null {
  if (e.fehler.length) return localizedCopy.schemaHintErrorArgumentsNotFitTool(`${e.fehler.slice(0, 6).join("; ")}`);
  if (e.entfernt.length) return localizedCopy.schemaHintNoteUnrequestedFieldsHaveNot(`${e.entfernt.slice(0, 8).join(", ")}`);
  return null;
}

// Preserve the existing module API for consumers.
export type { SchemaResult as SchemaErgebnis };
export { validateArguments as pruefeArgumente };
export { schemaHint as schemaHinweis };
