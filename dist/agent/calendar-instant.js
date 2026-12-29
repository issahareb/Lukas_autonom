// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
// An explicit numeric offset selects one side of a daylight-saving fold.
// An IANA wall-clock constraint also has to agree with the resulting instant.
const validClock = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?$/;
const formatters = new Map();
function clock(zone) {
    if (typeof zone !== "string" ||
        !zone.trim() ||
        zone.length > 128 ||
        zone.startsWith("+") ||
        zone.startsWith("-"))
        throw Error("Expected an IANA time zone.");
    let formatter = formatters.get(zone);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat("en-CA", {
            timeZone: zone,
            calendar: "iso8601",
            numberingSystem: "latn",
            hourCycle: "h23",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            fractionalSecondDigits: 3,
        });
        if (formatters.size >= 64)
            formatters.clear();
        formatters.set(zone, formatter);
    }
    return formatter;
}
function localTime(at, zone) {
    const d = Object.fromEntries(clock(zone)
        .formatToParts(at)
        .map((part) => [part.type, part.value]));
    return Date.parse(d.year.padStart(4, "0") +
        "-" +
        d.month +
        "-" +
        d.day +
        "T" +
        d.hour +
        ":" +
        d.minute +
        ":" +
        d.second +
        "." +
        d.fractionalSecond +
        "Z");
}
function wall(value) {
    const match = validClock.exec(value);
    if (!match)
        throw Error("Invalid calendar time.");
    const ms = Date.parse(value + "Z");
    if (!Number.isFinite(ms) ||
        new Date(ms).toISOString().slice(0, 10) !== match[1])
        throw Error("Invalid civil date.");
    return ms;
}
export function calendarInstant(value, zone) {
    if (typeof value !== "string")
        throw Error("Missing calendar time.");
    const offset = /(Z|[+-](?:(?:0[0-9]|1[0-3]):[0-5]\d|14:00))$/.exec(value);
    if (!offset || offset[0] === "-00:00")
        throw Error("Use an explicit known UTC offset.");
    const expected = wall(value.slice(0, offset.index));
    const result = Date.parse(value);
    if (!Number.isFinite(result) ||
        (zone !== undefined && localTime(result, zone) !== expected))
        throw Error("Time zone and UTC offset disagree.");
    return result;
}
/** A local iCalendar property has no offset. Resolve the actual offsets on
 * both sides of a clock change, including non-hour and half-hour transitions.
 * Generated files must express missing or repeated wall times unambiguously. */
export function calendarLocal(value, zone) {
    const expected = wall(value);
    const offsets = new Set();
    for (const delta of [-36, 0, 36]) {
        const at = expected + delta * 3600000;
        offsets.add(localTime(at, zone) - at);
    }
    const matches = [...offsets]
        .map((offset) => expected - offset)
        .filter((at) => localTime(at, zone) === expected);
    if (matches.length !== 1)
        throw Error("Nonexistent or ambiguous wall time. Use UTC.");
    return matches[0];
}
