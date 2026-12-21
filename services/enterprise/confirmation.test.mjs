// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { KINDS } from "./actions.mjs";

test("only consistent create confirmations can close a ClickUp action", async () => {
  const config = { ENTERPRISE_CLICKUP_TOKEN: "fixture", ENTERPRISE_CLICKUP_LIST_IDS: "1" };
  const proposal = { list_id: "1", name: "Example" };
  for (const [status, data, expected] of [
    [200, {}, "erfolgreich"], [201, { name: "Example", list: { id: "1" } }, "erfolgreich"],
    [202, {}, "unklar"], [206, {}, "unklar"], [200, { ok: false }, "unklar"],
    [201, { errors: ["conflict"] }, "unklar"], [200, { success: false }, "unklar"],
    [200, { list: { id: "2" } }, "unklar"], [200, { name: "Other" }, "unklar"],
  ]) {
    let calls = 0;
    const receipt = await KINDS.clickup_task.execute(proposal, config, async () => {
      calls++;
      return Response.json({ id: "item", ...data }, { status });
    });
    assert.equal(JSON.parse(receipt).status, expected);
    assert.equal(calls, 1);
  }
});
