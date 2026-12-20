// SPDX-License-Identifier: AGPL-3.0-only
import {calendarInstant} from "@workspace/lukas-core/agent/calendar-instant";
// Pure interval checker. Reads only the supplied rows and never an account.
const interval = {
  type: "object",
  additionalProperties: false,
  required: ["person", "start", "end"],
  properties: {
    person: { type: "string" },
    start: { type: "string" },
    end: { type: "string" },
    timeZone: {type:"string",description:"IANA zone for the written local times in this row. Separate from the day-counting zone."},
  },
};
const rows = { type: "array", items: interval, maxItems: 512 };
export const scheduleTool = {
  type: "function" as const,
  function: {
    name: "check_schedule",
    description:
      "Local conflict check only. Supply one row per person per interval. Use consistent person IDs and ISO times with UTC offset. Include all existing meetings and unavailable windows. Optional dailyLimit counts meeting starts in the specified IANA timeZone. Returns zero-based row indices.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["proposed", "existing", "unavailable"],
      properties: {
        proposed: rows,
        existing: rows,
        unavailable: rows,
        dailyLimit: { type: "integer", minimum: 1 },
        timeZone: { type: "string" },
      },
    },
  },
};

function intervals(value: unknown) {
  if (!Array.isArray(value) || value.length > rows.maxItems)
    throw Error("Expected up to 512 calendar entries per group.");
  return value.map((row, index) => {
    if (
      !row ||
      typeof row.person !== "string" ||
      !row.person.trim() ||
      row.person.length > 200 ||
      Object.keys(row).some((k) => !Object.hasOwn(interval.properties, k))
    )
      throw Error("Invalid calendar row.");
    const start = calendarInstant(row.start,row.timeZone),
      end = calendarInstant(row.end,row.timeZone);
    if (end <= start)
      throw Error("Calendar interval must have positive duration.");
    return {
      person: row.person.trim().normalize("NFC").toLowerCase(),
      start,
      end,
      index,
    };
  });
}
export function checkSchedule(data: Record<string, unknown>): string {
  if (
    Object.keys(data).some(
      (k) => !Object.hasOwn(scheduleTool.function.parameters.properties, k),
    )
  )
    throw Error("Unknown schedule constraint.");
  const proposed = intervals(data.proposed),
    existing = intervals(data.existing),
    unavailable = intervals(data.unavailable);
  if (!proposed.length) throw Error("No proposed meetings supplied.");
  const limit = data.dailyLimit;
  if (
    limit !== undefined &&
    (typeof limit !== "number" ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      typeof data.timeZone !== "string")
  )
    throw Error("A positive dailyLimit requires an explicit timeZone.");
  const clock =
    typeof data.timeZone === "string"
      ? new Intl.DateTimeFormat("en-CA", {
          timeZone: data.timeZone,
          dateStyle: "short",
        })
      : undefined;
  const conflicts: { proposed: number; with: string; row?: number }[] = [];
  const dates = new Map<number, string>();
  const day = (t: number) => {
    if (!dates.has(t)) dates.set(t, clock!.format(t));
    return dates.get(t);
  };
  const meetings = [...existing, ...proposed];
  for (const p of proposed) {
    for (const [group, others] of Object.entries({
      unavailable,
      existing,
      proposed,
    })) {
      const match = others.find(
        (o) =>
          p.person === o.person &&
          (group !== "proposed" || o.index < p.index) &&
          p.start < o.end &&
          o.start < p.end,
      );
      if (match)
        conflicts.push({ proposed: p.index, with: group, row: match.index });
    }
    if (
      typeof limit === "number" &&
      meetings.filter(
        (o) => p.person === o.person && day(o.start) === day(p.start),
      ).length > limit
    )
      conflicts.push({ proposed: p.index, with: "dailyLimit" });
  }
  return JSON.stringify({
    checkedRows: proposed.length,
    dailyLimitChecked: limit !== undefined,
    conflictFreeForSuppliedIntervals: !conflicts.length,
    firstConflicts: conflicts.slice(0, 32),
    omitted: Math.max(0, conflicts.length - 32),
    scope:
      "Supplied rows only. Verify roster, recurrence expansion and coverage against source calendars.",
  });
}
