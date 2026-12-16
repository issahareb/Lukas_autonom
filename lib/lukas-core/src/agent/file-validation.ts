// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { parseStrictJson } from "./strict-json";
import { extname } from "node:path";
import { parse as parseRows } from "csv-parse/sync";
import ICAL from "ical.js";
import { SaxesParser } from "saxes";

// Structural checks for small, generated UTF-8 deliverables. Never return
// parser exceptions: they may quote confidential content from the file.
export function fileProblem(path: string, text: string): string | undefined {
  const ext = extname(path).toLowerCase();
  const body = text.replace(/^\uFEFF/, "");
  if (ext === ".json" || ext === ".jsonl" || ext === ".ndjson") {
    try {
      if (ext === ".json") parseStrictJson(body);
      else for (const line of body.replace(/\r?\n$/, "").split(/\r?\n/)) parseStrictJson(line);
    } catch {
      if (body.includes("'")) return "Invalid JSON. Use double quotes around keys and strings";
      return ext === ".json" ? "Invalid JSON document" : "Expected one JSON value per line";
    }
  } else if (ext === ".xml" || ext === ".svg") {
    try {
      let root: string | undefined;
      const parser = new SaxesParser({ xmlns: true });
      parser.on("opentag", tag => { root ??= tag.local; });
      parser.write(body).close();
      if (ext === ".svg" && root !== "svg") return "Expected an SVG document root";
    } catch {
      return "Malformed XML document";
    }
  } else if (ext === ".csv" || ext === ".tsv") {
    try {
      const rows = parseRows(body, { delimiter: ext === ".tsv" ? "\t" : ",", skip_empty_lines: true });
      if (!rows.length) return "Missing table rows";
    } catch {
      return "Invalid quoting or inconsistent field count in table";
    }
  } else if (ext === ".ics" || (!ext && /^BEGIN:VCALENDAR\s*$/im.test(body.split("\n", 1)[0]!))) {
    // RFC 5545 sections 3.4 and 3.6. Structural subset, no recurrence expansion.
    try {
      const calendar = new ICAL.Component(ICAL.parse(body));
      if (calendar.name !== "vcalendar" || !calendar.getAllSubcomponents().length)
        return "Calendar requires a component";
      for (const key of ["version", "prodid"]) {
        if (calendar.getAllProperties(key).length !== 1 || !calendar.getFirstPropertyValue(key))
          return "Calendar requires a single " + key.toUpperCase();
      }
      for (const item of calendar.getAllSubcomponents()) {
        if (!["vevent", "vtodo", "vjournal", "vfreebusy"].includes(item.name)) continue;
        for (const key of ["uid", "dtstamp"]) {
          if (item.getAllProperties(key).length !== 1 || !item.getFirstPropertyValue(key))
            return "Missing or duplicate " + key.toUpperCase() + " in " + item.name;
        }
        if (item.name === "vevent" && !calendar.hasProperty("method") && !item.hasProperty("dtstart"))
          return "Event requires DTSTART when METHOD is absent";
      }
    } catch {
      return "Malformed calendar document";
    }
  }
  return undefined;
}
