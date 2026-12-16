import { extname } from "node:path";

function field(value: unknown, delimiter: string): string {
  if (typeof value !== "string" && typeof value !== "boolean" &&
      !(typeof value === "number" && Number.isFinite(value))) throw Error("Invalid cell");
  const text = String(value);
  return text.includes(delimiter) || /["\r\n]/.test(text)
    ? '"' + text.replaceAll('"', '""') + '"' : text;
}

/** Serialize parsed tool arguments without evaluating expressions or inventing fields. */
export function serializeData(path: string, data: unknown): string {
  const format = extname(path).toLowerCase();
  if (!data || typeof data !== "object") throw Error("Expected an object or array");
  const encoded = JSON.stringify(data, (_key, value) => {
    if (typeof value === "number" && !Number.isFinite(value)) throw Error("Invalid number");
    return value;
  });
  if (format === ".json") return encoded + "\n";
  if (!Array.isArray(data) || !data.length) throw Error("Expected rows");
  if (format === ".jsonl" || format === ".ndjson")
    return data.map(row => JSON.stringify(row)).join("\n") + "\n";
  if (format !== ".csv" && format !== ".tsv") throw Error("Unsupported format");
  const delimiter = format === ".tsv" ? "\t" : ",";
  const width = data[0]?.length;
  return data.map(row => {
    if (!Array.isArray(row) || !width || row.length !== width) throw Error("Invalid row");
    return row.map(value => field(value, delimiter)).join(delimiter);
  }).join("\r\n") + "\r\n";
}
