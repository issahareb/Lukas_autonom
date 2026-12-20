// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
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

export type SchemaErgebnis = {
  /** Arguments as it gets the tool (without unknown fields). */
  input: Record<string, unknown>;
  /** Removed unknown fields (path) for the indication to the model. */
  entfernt: string[];
  /** Hard errors: Tool is not running. */
  fehler: string[];
};

const KENNUNG = /(_id|_ref|Id|Ref)$/;

function istObjekt(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function typPasst(wert: unknown, typ: string): boolean {
  switch (typ) {
    case "string": return typeof wert === "string";
    case "number": return typeof wert === "number" && Number.isFinite(wert);
    case "integer": return typeof wert === "number" && Number.isInteger(wert);
    case "boolean": return typeof wert === "boolean";
    case "array": return Array.isArray(wert);
    case "object": return istObjekt(wert);
    case "null": return wert === null;
    default: return true;
  }
}

/*
 * Models often send numbers and truth values as text ("5", "true"). This was previously allowed (the
 * tools convert themselves) and remains so: clear texts are converted instead of rejected.
 */
function wandle(wert: unknown, typen: string[]): unknown {
  if (typeof wert !== "string" || typen.includes("string")) return wert;
  const t = wert.trim();
  if ((typen.includes("integer") || typen.includes("number")) && /^-?\d+(\.\d+)?$/.test(t)) {
    const n = Number(t);
    if (typen.includes("number") || Number.isInteger(n)) return n;
  }
  if (typen.includes("boolean") && (t === "true" || t === "false")) return t === "true";
  return wert;
}

function pruefeWert(pfad: string, name: string, roh: unknown, schema: Schema, tiefe: number, e: SchemaErgebnis): unknown {
  const typen = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
  const wert = wandle(roh, typen);
  if (typen.length && !typen.some((t) => typPasst(wert, t))) {
    e.fehler.push(`${pfad}: erwartet ${typen.join(" oder ")}`);
    return wert;
  }
  if (Array.isArray(schema.enum) && schema.enum.length && !schema.enum.some((x) => x === wert)) {
    e.fehler.push(`${pfad}: nur erlaubte Werte (${schema.enum.map((x) => JSON.stringify(x)).join(", ")})`);
    return wert;
  }
  if (KENNUNG.test(name) && typeof wert === "string" && /\s/.test(wert.trim())) {
    e.fehler.push(`${pfad}: erwartet eine Kennung, keinen Namen – Kennung erst mit einem Werkzeug nachschlagen`);
    return wert;
  }
  if (tiefe < 2 && istObjekt(wert) && schema.properties) return pruefeObjekt(pfad, wert, schema, tiefe + 1, e);
  if (tiefe < 2 && Array.isArray(wert) && schema.items) {
    return wert.map((x, i) => pruefeWert(`${pfad}[${i}]`, name, x, schema.items!, tiefe + 1, e));
  }
  return wert;
}

function pruefeObjekt(pfad: string, wert: Record<string, unknown>, schema: Schema, tiefe: number, e: SchemaErgebnis): Record<string, unknown> {
  const props = schema.properties ?? {};
  const offen = schema.additionalProperties === true || istObjekt(schema.additionalProperties);
  const aus: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(wert)) {
    const unter = pfad ? `${pfad}.${k}` : k;
    if (!(k in props)) {
      if (offen) aus[k] = v;
      else e.entfernt.push(unter);
      continue;
    }
    aus[k] = pruefeWert(unter, k, v, props[k], tiefe, e);
  }
  for (const k of schema.required ?? []) {
    if (!(k in wert) || wert[k] === undefined) e.fehler.push(`${pfad ? `${pfad}.` : ""}${k}: Pflichtfeld fehlt`);
  }
  return aus;
}

/**
 * Check arguments against a tool's parameter scheme, and without a usable schema (no or empty
 * properties), everything remains as it is.
 */
export function pruefeArgumente(input: Record<string, unknown>, schema: unknown): SchemaErgebnis {
  const e: SchemaErgebnis = { input, entfernt: [], fehler: [] };
  // Empty properties are considered "undescribed" (placeholders, loose foreign schemes), not "no
  // fields allowed".
  if (!istObjekt(schema) || !istObjekt(schema.properties) || Object.keys(schema.properties).length === 0) return e;
  e.input = pruefeObjekt("", input, schema as Schema, 0, e);
  return e;
}

/** Note text for the model (field names, no values). */
export function schemaHinweis(e: SchemaErgebnis): string | null {
  if (e.fehler.length) return `Fehler: Argumente passen nicht zum Werkzeug – ${e.fehler.slice(0, 6).join("; ")}. Nicht ausgeführt.`;
  if (e.entfernt.length) return `Hinweis: nicht verlangte Felder wurden nicht übergeben (${e.entfernt.slice(0, 8).join(", ")}). Setze nur Felder, die der Auftrag verlangt und das Werkzeug kennt.`;
  return null;
}
