// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { requireSlots } from "./soak-capacity.mjs";

const healthy = { free: 48, allowed: true, unrestricted: true, personal: -1 };
test("the endurance gate accepts a dedicated cluster with sufficient ordinary slots", () => {
  requireSlots(healthy);
  requireSlots({ ...healthy, unrestricted: false, personal: 26 });
});
test("reserved slots, unexpectedly limited roles and incomplete capacity records cannot admit a run", () => {
  for (const free of [47, 0, -1, null, NaN, "100", 100.25, Infinity])
    assert.throws(() => requireSlots({ ...healthy, free }), /slots/);
  assert.throws(() => requireSlots({ ...healthy, allowed: false }), /role/);
  for (const personal of [25, null, undefined, "26", NaN, -2]) {
    assert.throws(() => requireSlots({ ...healthy, unrestricted: false, personal }), /role/);
  }
  requireSlots({ ...healthy, unrestricted: false });
});
