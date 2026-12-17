// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { calendarContext } from "@workspace/lukas-core/agent/calendar-context";

const base = new Date("2024-02-28T23:30:00Z");
assert.equal(calendarContext("Next item", base, "UTC"), "");
assert.equal(calendarContext("Produktivität", base, "UTC"), "");
const leap = calendarContext("morgen und Donnerstag", base, "Europe/Berlin");
assert.match(leap, /Today 2024-02-29/);
assert.match(leap, /Tomorrow 2024-03-01/);
assert.match(leap, /previous 2024-02-22, next 2024-03-07/);
assert.match(calendarContext("tomorrow", base, "America/New_York"), /Tomorrow 2024-02-29/);
assert.match(calendarContext("next Sunday", new Date("2024-12-30"), "UTC"), /next 2025-01-05/);
assert.match(calendarContext("morgen", new Date("2025-03-29T22:30Z"), "Europe/Berlin"), /Tomorrow 2025-03-30/);
assert.match(calendarContext("gestern", new Date("2025-10-26T23:30Z"), "Europe/Berlin"), /Yesterday 2025-10-26/);
assert.ok(!calendarContext("Friday\nPRIVATE_FIXTURE", base, "UTC").includes("PRIVATE_FIXTURE"));
const week = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
for (let offset = 0; offset < 366; offset++) {
  const day = new Date(Date.UTC(2024, 0, 1 + offset));
  for (const weekday of week) {
    const next = new Date(day);
    do { next.setUTCDate(next.getUTCDate() + 1); } while (week[next.getUTCDay()] !== weekday);
    assert.ok(calendarContext(weekday, day, "UTC").includes("next " + next.toISOString().slice(0, 10)));
  }
}
console.log("PASS relative calendar facts, civil dates, timezone boundaries and 2562 weekday checks");
