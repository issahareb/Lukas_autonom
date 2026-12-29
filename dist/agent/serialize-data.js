// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { extname } from "node:path";
function field(value, delimiter) {
    if (typeof value !== "string" && typeof value !== "boolean" &&
        !(typeof value === "number" && Number.isFinite(value)))
        throw Error("Invalid cell");
    const text = String(value);
    return text.includes(delimiter) || /["\r\n]/.test(text)
        ? '"' + text.replaceAll('"', '""') + '"' : text;
}
/** Serialize parsed tool arguments without evaluating expressions or inventing fields. */
export function serializeData(path, data) {
    const format = extname(path).toLowerCase();
    if (!data || typeof data !== "object")
        throw Error("Expected an object or array");
    const encoded = JSON.stringify(data, (_key, value) => {
        if (typeof value === "number" && !Number.isFinite(value))
            throw Error("Invalid number");
        return value;
    });
    if (format === ".json")
        return encoded + "\n";
    if (!Array.isArray(data) || !data.length)
        throw Error("Expected rows");
    if (format === ".jsonl" || format === ".ndjson")
        return data.map(row => JSON.stringify(row)).join("\n") + "\n";
    if (format !== ".csv" && format !== ".tsv")
        throw Error("Unsupported format");
    const delimiter = format === ".tsv" ? "\t" : ",";
    // For records the first row defines column order. Never infer defaults
    // or discard a field when later rows have a different shape.
    let rows = data;
    if (!Array.isArray(data[0])) {
        const columns = Object.keys(data[0] ?? {});
        if (!columns.length || columns.some(key => !key.trim()))
            throw Error("Invalid columns");
        rows = [columns, ...data.map(record => {
                if (!record || typeof record !== "object" || Array.isArray(record) ||
                    Object.keys(record).length !== columns.length ||
                    columns.some(key => !Object.prototype.hasOwnProperty.call(record, key)))
                    throw Error("Inconsistent columns");
                return columns.map(key => record[key]);
            })];
    }
    const width = Array.isArray(rows[0]) ? rows[0].length : 0;
    return rows.map(row => {
        if (!Array.isArray(row) || !width || row.length !== width)
            throw Error("Invalid row");
        return row.map(value => field(value, delimiter)).join(delimiter);
    }).join("\r\n") + "\r\n";
}
