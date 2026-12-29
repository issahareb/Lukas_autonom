// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { parseStrictJson } from "./strict-json.js";
import { calendarInstant, calendarLocal } from "./calendar-instant.js";
import { extname } from "node:path";
import { parse as parseRows } from "csv-parse/sync";
import ICAL from "ical.js";
import { SaxesParser } from "saxes";
// Read the original property values before ical.js normalizes impossible
// dates. A DATE ends on the exclusive end day. Timed entries use instants.
function instant(prop) {
    const [, params, type, value] = prop.toJSON();
    if (typeof value !== "string")
        throw Error();
    const zone = params.tzid;
    if (type === "date" && /^\d{4}-\d\d-\d\d$/.test(value) && zone === undefined)
        return { kind: "date", ms: calendarInstant(value + "T00:00:00Z") };
    if (type !== "date-time" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ?$/.test(value))
        throw Error();
    if (zone !== undefined) {
        if (typeof zone !== "string" || value.endsWith("Z"))
            throw Error();
        return { kind: "absolute", ms: calendarLocal(value, zone) };
    }
    if (value.endsWith("Z"))
        return { kind: "absolute", ms: calendarInstant(value) };
    return { kind: "floating", ms: calendarInstant(value + "Z") };
}
function eventProblem(item) {
    const starts = item.getAllProperties("dtstart"), ends = item.getAllProperties("dtend"), durations = item.getAllProperties("duration");
    if (starts.length > 1 || ends.length + durations.length > 1)
        return "Duplicate or conflicting event time properties";
    try {
        const start = starts[0] && instant(starts[0]);
        if (ends[0]) {
            const end = instant(ends[0]);
            if (!start || start.kind !== end.kind || start.ms >= end.ms)
                throw Error();
        }
        if (durations[0]) {
            const value = durations[0].toJSON()[3];
            if (!start || typeof value !== "string" || !/^\+?P(?:\d+W|(?:\d+D)?(?:T(?:\d+H)?(?:\d+M)?(?:\d+S)?)?)$/.test(value) ||
                value.endsWith("T") || (start.kind === "date" && value.includes("T")))
                throw Error();
            const seconds = ICAL.Duration.fromString(value).toSeconds();
            if (!Number.isSafeInteger(seconds) || seconds <= 0)
                throw Error();
        }
    }
    catch {
        return "Invalid or ambiguous calendar interval. Check local dates, time zone and duration or use UTC.";
    }
    return undefined;
}
// Structural checks for small, generated UTF-8 deliverables. Never return
// parser exceptions: they may quote confidential content from the file.
export function fileProblem(path, text) {
    const ext = extname(path).toLowerCase();
    const body = text.replace(/^\uFEFF/, "");
    if (ext === ".json" || ext === ".jsonl" || ext === ".ndjson") {
        try {
            if (ext === ".json")
                parseStrictJson(body);
            else
                for (const line of body.replace(/\r?\n$/, "").split(/\r?\n/))
                    parseStrictJson(line);
        }
        catch {
            if (body.includes("'"))
                return "Invalid JSON. Use double quotes around keys and strings";
            return ext === ".json" ? "Invalid JSON document" : "Expected one JSON value per line";
        }
    }
    else if (ext === ".xml" || ext === ".svg") {
        try {
            let root;
            const parser = new SaxesParser({ xmlns: true });
            parser.on("opentag", tag => { root ??= tag.local; });
            parser.write(body).close();
            if (ext === ".svg" && root !== "svg")
                return "Expected an SVG document root";
        }
        catch {
            return "Malformed XML document";
        }
    }
    else if (ext === ".csv" || ext === ".tsv") {
        try {
            const rows = parseRows(body, { delimiter: ext === ".tsv" ? "\t" : ",", skip_empty_lines: true });
            if (!rows.length)
                return "Missing table rows";
        }
        catch {
            return "Invalid quoting or inconsistent field count in table";
        }
    }
    else if (ext === ".ics" || (!ext && /^BEGIN:VCALENDAR\s*$/im.test(body.split("\n", 1)[0]))) {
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
                if (!["vevent", "vtodo", "vjournal", "vfreebusy"].includes(item.name))
                    continue;
                for (const key of ["uid", "dtstamp"]) {
                    if (item.getAllProperties(key).length !== 1 || !item.getFirstPropertyValue(key))
                        return "Missing or duplicate " + key.toUpperCase() + " in " + item.name;
                }
                const stamp = item.getFirstProperty("dtstamp");
                if (!String(stamp.toJSON()[3]).endsWith("Z") || instant(stamp).kind !== "absolute")
                    return "Expected UTC DTSTAMP";
                if (item.name === "vevent") {
                    const issue = eventProblem(item);
                    if (issue)
                        return issue;
                }
                if (item.name === "vevent" && !calendar.hasProperty("method") && !item.hasProperty("dtstart"))
                    return "Event requires DTSTART when METHOD is absent";
            }
        }
        catch {
            return "Malformed calendar document";
        }
    }
    return undefined;
}
