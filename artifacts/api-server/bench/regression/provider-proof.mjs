// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { mitAktionsbuch as dispatch } from "@workspace/lukas-core/agent/action-ledger";
import { KINDS } from "../../../../services/enterprise/actions.mjs";

// A JSON error, malformed 2xx or gateway timeout cannot prove acceptance.
// No request leaves this process.
const config = { ENTERPRISE_CLICKUP_TOKEN: "fixture", ENTERPRISE_CLICKUP_LIST_IDS: "111" };
const payload = { name: "Review", list_id: "111" };
for (const allowed of ["", "222"]) {
  let calls = 0;
  await assert.rejects(
    () => KINDS.clickup_task.execute(payload, { ...config, ENTERPRISE_CLICKUP_LIST_IDS: allowed }, async () => {
      calls++;
      return Response.json({ id: "should-not-send" });
    }),
    /Liste nicht freigegeben/,
  );
  assert.equal(calls, 0, "A removed or mismatched list must block dispatch before the provider call");
}
for (const [status, body, expected] of [
  [200, {}, "unklar"],
  [201, { id: "" }, "unklar"],
  [200, { id: "bad\nid" }, "unklar"],
  [200, { id: "ok", list: { id: "222" } }, "unklar"],
  [200, { id: "ok", name: "Unrelated" }, "unklar"],
  [202, {}, "unklar"],
  [408, {}, "unklar"],
  [502, {}, "unklar"],
  [400, { err: "invalid" }, "fehlgeschlagen"],
  [201, { id: "abc123" }, "erfolgreich"],
]) {
  const result = await KINDS.clickup_task.execute(payload, config, async () => Response.json(body, { status }));
  assert.equal(
    JSON.parse(result).status,
    expected,
    "Unverified ClickUp response " + JSON.stringify([status, body]),
  );
}
let closed;
const book = {
  async offeneUnklare() {
    return [];
  },
  async reserviere() {
    return 1;
  },
  async schliesse(_, status) {
    closed = status;
  },
};
for (const status of ["unknown", "disputed", "pending", "uncertain", "unklar"]) {
  const result = await dispatch(
    "mcp_call",
    { tool: "order", args: { sku: "123", qty: 4 } },
    1,
    async () => JSON.stringify({ status }),
    book,
  );
  assert.equal(closed, "unklar", result);
}
console.log("PASS malformed and unrelated responses, timeout, unambiguous rejection and provider confirmation");
