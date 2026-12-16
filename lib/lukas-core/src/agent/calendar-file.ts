// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from "node:crypto";
import ICAL from "ical.js";

// A file export only. No account lookup, invitations or network side effects.
function instant(value: unknown) {
  if (typeof value !== "string") throw Error("Time required");
  const parts = /^(\d{4}-\d\d-\d\d)T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (!parts) throw Error("Expected ISO time with offset");
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) ||
      new Date(parts[1] + "T00:00:00Z").toISOString().slice(0, 10) !== parts[1])
    throw Error("Invalid date");
  return date;
}

function text(value: unknown) {
  if (typeof value !== "string" || !value.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value))
    throw Error("Invalid calendar text");
  return value.replace(/\r\n?/g, "\n");
}

export function calendarFile(args: Record<string, unknown>, now = new Date()): string {
  const keys = ["title", "start", "end", "location", "description", "attendees"];
  if (Object.keys(args).some(key => !keys.includes(key))) throw Error("Unsupported field");
  const start = instant(args.start);
  const end = args.end === undefined ? undefined : instant(args.end);
  if (end && end <= start) throw Error("End must follow start");
  const calendar = new ICAL.Component("vcalendar");
  calendar.addPropertyWithValue("version", "2.0");
  calendar.addPropertyWithValue("prodid", "-//L.U.K.A.S.//Calendar Export//EN");
  const event = new ICAL.Component("vevent");
  event.addPropertyWithValue("uid", randomUUID());
  event.addPropertyWithValue("dtstamp", ICAL.Time.fromJSDate(now, true));
  event.addPropertyWithValue("dtstart", ICAL.Time.fromJSDate(start, true));
  if (end) event.addPropertyWithValue("dtend", ICAL.Time.fromJSDate(end, true));
  event.addPropertyWithValue("summary", text(args.title));
  for (const key of ["location", "description"]) {
    if (args[key] !== undefined) event.addPropertyWithValue(key, text(args[key]));
  }
  const people = args.attendees === undefined ? [] : args.attendees;
  if (!Array.isArray(people)) throw Error("Expected addresses");
  for (const address of new Set(people)) {
    if (typeof address !== "string" || !/^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(address))
      throw Error("Invalid attendee address");
    event.addPropertyWithValue("attendee", "mailto:" + address);
  }
  calendar.addSubcomponent(event);
  return calendar.toString() + "\r\n";
}
