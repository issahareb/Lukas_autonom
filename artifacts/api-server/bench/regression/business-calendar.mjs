// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ICAL from "ical.js";
import { calendarFile } from "@workspace/lukas-core/agent/calendar-file";
import { fileProblem } from "@workspace/lukas-core/agent/file-validation";
import { fileBroker } from "../paw/workspace.ts";
import { checkSchedule } from "../../src/lib/workspace-calendar.ts";
import { isolate } from "./local-only.mjs";
isolate();
const failures = [];
async function check(label, test) {
  try {
    await test();
    console.log("PASS", label);
  } catch (error) {
    failures.push(label + " " + String(error.message).slice(0, 100));
  }
}
const spring = {
  title: "Sales & operations, Berlin",
  timeZone: "Europe/Berlin",
  start: "2027-03-28T01:45:00+01:00",
  end: "2027-03-28T03:15:00+02:00",
  attendees: ["owner@example.org", "client@example.org"],
};
const fall = {
  ...spring,
  start: "2027-10-31T02:15:00+02:00",
  end: "2027-10-31T02:15:00+01:00",
};
const clock = new Date("2027-01-01T12:00:00Z");
const asMeeting = (s) => ({
  person: "Sales",
  start: s.start,
  end: s.end,
  timeZone: s.timeZone,
});
const inspect = (s) =>
  JSON.parse(
    checkSchedule({ proposed: [asMeeting(s)], existing: [], unavailable: [] }),
  );
for (const [event, start, end] of [
  [spring, "2027-03-28T00:45:00.000Z", "2027-03-28T01:15:00.000Z"],
  [fall, "2027-10-31T00:15:00.000Z", "2027-10-31T01:15:00.000Z"],
]) {
  await check("DST retains exact absolute duration " + start, () => {
    const file = calendarFile(event, clock);
    const parsed = new ICAL.Component(ICAL.parse(file)).getFirstSubcomponent(
      "vevent",
    );
    assert.equal(
      parsed.getFirstPropertyValue("dtstart").toJSDate().toISOString(),
      start,
    );
    assert.equal(
      parsed.getFirstPropertyValue("dtend").toJSDate().toISOString(),
      end,
    );
    assert.deepEqual(
      parsed.getAllProperties("attendee").map((p) => p.getFirstValue()),
      event.attendees.map((a) => "mailto:" + a),
    );
    assert.equal(fileProblem("event.ics", file), undefined);
    assert.equal(inspect(event).conflictFreeForSuppliedIntervals, true);
  });
}
await check(
  "impossible wall times, false offsets, ambiguous dates and bad addresses stop the export",
  () => {
    const { timeZone, ...basic } = spring;
    for (const start of [
      "2027-03-28T02:30:00+01:00",
      "2027-03-28T02:15:00+02:00",
      "2027-03-28T01:30:00+02:00",
      "2027-03-28T00:01:00-00:00",
    ]) {
      assert.throws(() => calendarFile({ ...spring, start }));
      assert.throws(() => inspect({ ...spring, start }));
    }
    for (const offset of ["+14:30", "+20:00", "-00:00"])
      assert.throws(() =>
        calendarFile({ ...basic, start: "2027-03-27T04:30:00" + offset }),
      );
    for (const bad of [
      "a@..example.org",
      "..a@example.org",
      "a@-example.com",
      "b@example.com\r\ncc:someone@example.com",
    ])
      assert.throws(() => calendarFile({ ...basic, attendees: [bad] }));
    assert.doesNotThrow(() =>
      calendarFile({ ...basic, title: "Week 4", start: "2027-03-28T00:01Z" }),
    );
  },
);
const raw = (fields) =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Fixture//EN",
    "BEGIN:VEVENT",
    "UID:example",
    "DTSTAMP:20270101T120000Z",
    ...fields,
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
await check("reopened calendar interval, type and zone agree", () => {
  for (const fields of [
    ["DTSTART:20270230T100000Z"],
    ["DTSTART:20270902T290000Z"],
    ["DTSTART:20270203T090000Z", "DTEND:20270203T080000Z"],
    ["DTSTART:20270203T090000Z", "DTSTART:20270204T090000Z"],
    ["DTSTART:20270203T090000Z", "DTEND:20270203T093000Z", "DURATION:PT5M"],
    ["DTSTART;TZID=Europe/Berlin:20270328T021000"],
    ["DTSTART;TZID=Europe/Berlin:20271031T021000"],
    ["DTSTART;VALUE=DATE:20270203", "DTEND:20270204T000000Z"],
    ["DTSTART:20270203T090000Z", "DURATION:-PT1H"],
  ])
    assert.ok(fileProblem("event.ics", raw(fields)), fields[0]);
  for (const fields of [
    ["DTSTART;VALUE=DATE:20270203", "DTEND;VALUE=DATE:20270204"],
    [
      "DTSTART;TZID=Asia/Kathmandu:20270203T113000",
      "DTEND;TZID=Europe/Berlin:20270203T071500",
    ],
    [
      "DTSTART;TZID=Europe/Berlin:20270328T014500",
      "DTEND;TZID=Europe/Berlin:20270328T031500",
    ],
    ["DTSTART:20270203T091000Z", "DURATION:PT30M"],
  ])
    assert.equal(fileProblem("event.ics", raw(fields)), undefined, fields[0]);
});
await check(
  "the file broker reopens a valid event and leaves it byte-identical on bad replacement",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "event-"));
    try {
      const { execute } = fileBroker(dir);
      const path = "meeting.ics";
      assert.match(
        await execute("write_calendar", { path, ...spring }),
        /^File saved/,
      );
      const verified = await readFile(join(dir, path), "utf8");
      assert.match(verified, /DTSTART:20270328T004500Z/);
      assert.match(
        await execute("write_file", {
          path,
          content: raw(["DTSTART:20270431T000000Z"]),
        }),
        /^Error/,
      );
      assert.equal(await readFile(join(dir, path), "utf8"), verified);
    } finally {
      await rm(dir, { recursive: true });
    }
  },
);
assert.deepEqual(failures, [], "Validated customer calendar files");
