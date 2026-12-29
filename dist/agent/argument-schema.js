// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { agentArgumentSchemaMessages as localizedCopy } from "../locales/de.js";
const IDENTIFIER = /(_id|_ref|Id|Ref)$/;
function isObject(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
}
function typeMatches(value, typeValue) {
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
function convert(value, types) {
    if (typeof value !== "string" || types.includes("string"))
        return value;
    const t = value.trim();
    if ((types.includes("integer") || types.includes("number")) && /^-?\d+(\.\d+)?$/.test(t)) {
        const n = Number(t);
        // A decimal string can round to a different integer before validation.
        // Keep exact, larger identifiers in schemas that explicitly accept strings.
        if (types.includes("number") || (Number.isSafeInteger(n) && !/\.\d*[1-9]/.test(t)))
            return n;
    }
    if (types.includes("boolean") && (t === "true" || t === "false"))
        return t === "true";
    return value;
}
function checkValue(path, name, raw, schema, depth, e) {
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
    if (depth < 2 && isObject(value) && schema.properties)
        return checkObject(path, value, schema, depth + 1, e);
    if (depth < 2 && Array.isArray(value) && schema.items) {
        return value.map((x, i) => checkValue(`${path}[${i}]`, name, x, schema.items, depth + 1, e));
    }
    return value;
}
function checkObject(path, value, schema, depth, e) {
    const props = schema.properties ?? {};
    const pending = schema.additionalProperties === true || isObject(schema.additionalProperties);
    const off = {};
    for (const [k, v] of Object.entries(value)) {
        const under = path ? `${path}.${k}` : k;
        if (!(k in props)) {
            if (pending)
                off[k] = v;
            else
                e.entfernt.push(under);
            continue;
        }
        off[k] = checkValue(under, k, v, props[k], depth, e);
    }
    for (const k of schema.required ?? []) {
        if (!(k in value) || value[k] === undefined)
            e.fehler.push(localizedCopy.checkObjectMandatoryFieldMissing(`${path ? `${path}.` : ""}`, `${k}`));
    }
    return off;
}
/**
 * Check arguments against a tool's parameter scheme, and without a usable schema (no or empty
 * properties), everything remains as it is.
 */
export function validateArguments(input, schema) {
    const e = { input, entfernt: [], fehler: [] };
    // Empty properties are considered "undescribed" (placeholders, loose foreign schemes), not "no
    // fields allowed".
    if (!isObject(schema) || !isObject(schema.properties) || Object.keys(schema.properties).length === 0)
        return e;
    e.input = checkObject("", input, schema, 0, e);
    return e;
}
/** Note text for the model (field names, no values). */
export function schemaHint(e) {
    if (e.fehler.length)
        return localizedCopy.schemaHintErrorArgumentsNotFitTool(`${e.fehler.slice(0, 6).join("; ")}`);
    if (e.entfernt.length)
        return localizedCopy.schemaHintNoteUnrequestedFieldsHaveNot(`${e.entfernt.slice(0, 8).join(", ")}`);
    return null;
}
export { validateArguments as pruefeArgumente };
export { schemaHint as schemaHinweis };
