// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from "node:crypto";
import ICAL from "ical.js";
import { calendarInstant } from "./calendar-instant.js";
// A file export only. No account lookup, invitations or network side effects.
function instant(value, zone) {
    const date = new Date(calendarInstant(value, zone));
    if (date.getUTCMilliseconds())
        throw Error("Calendar precision is one second.");
    return date;
}
function text(value) {
    if (typeof value !== "string" || !value.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value))
        throw Error("Invalid calendar text");
    return value.replace(/\r\n?/g, "\n");
}
export function calendarFile(args, now = new Date()) {
    const keys = ["title", "start", "end", "location", "description", "attendees", "timeZone"];
    if (Object.keys(args).some(key => !keys.includes(key)))
        throw Error("Unsupported field");
    const start = instant(args.start, args.timeZone);
    const end = args.end === undefined ? undefined : instant(args.end, args.timeZone);
    if (end && end <= start)
        throw Error("End must follow start");
    const calendar = new ICAL.Component("vcalendar");
    calendar.addPropertyWithValue("version", "2.0");
    calendar.addPropertyWithValue("prodid", "-//L.U.K.A.S.//Calendar Export//EN");
    const event = new ICAL.Component("vevent");
    event.addPropertyWithValue("uid", randomUUID());
    event.addPropertyWithValue("dtstamp", ICAL.Time.fromJSDate(now, true));
    event.addPropertyWithValue("dtstart", ICAL.Time.fromJSDate(start, true));
    if (end)
        event.addPropertyWithValue("dtend", ICAL.Time.fromJSDate(end, true));
    event.addPropertyWithValue("summary", text(args.title));
    for (const key of ["location", "description"]) {
        if (args[key] !== undefined)
            event.addPropertyWithValue(key, text(args[key]));
    }
    const people = args.attendees === undefined ? [] : args.attendees;
    if (!Array.isArray(people))
        throw Error("Expected addresses");
    for (const address of new Set(people)) {
        if (typeof address !== "string" || address.length > 254 || address.includes("..") ||
            !/^[a-z0-9_+-](?:[a-z0-9._+-]*[a-z0-9_+-])?@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(address) ||
            address.indexOf("@") > 64)
            throw Error("Invalid attendee address");
        event.addPropertyWithValue("attendee", "mailto:" + address);
    }
    calendar.addSubcomponent(event);
    return calendar.toString() + "\r\n";
}
