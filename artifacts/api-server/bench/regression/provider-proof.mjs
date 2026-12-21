// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { mitAktionsbuch as dispatch } from "@workspace/lukas-core/agent/action-ledger";
import { KINDS } from "../../../../services/enterprise/actions.mjs";

// A JSON error, malformed 2xx or gateway timeout cannot prove acceptance.
// No request leaves this process.
const config = {
  ENTERPRISE_CLICKUP_TOKEN: "fixture",
  ENTERPRISE_CLICKUP_LIST_IDS: "111",
};
const payload = { name: "Review", list_id: "111" };
for (const allowed of ["", "222"]) {
  let calls = 0;
  await assert.rejects(
    () =>
      KINDS.clickup_task.execute(
        payload,
        { ...config, ENTERPRISE_CLICKUP_LIST_IDS: allowed },
        async () => {
          calls++;
          return Response.json({ id: "should-not-send" });
        },
      ),
    /Liste nicht freigegeben/,
  );
  assert.equal(
    calls,
    0,
    "A removed or mismatched list must block dispatch before the provider call",
  );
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
  const result = await KINDS.clickup_task.execute(payload, config, async () =>
    Response.json(body, { status }),
  );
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
for (const status of [
  "unknown",
  "disputed",
  "pending",
  "uncertain",
  "unklar",
]) {
  const result = await dispatch(
    "mcp_call",
    { tool: "order", args: { sku: "123", qty: 4 } },
    1,
    async () => JSON.stringify({ status }),
    book,
  );
  assert.equal(closed, "unklar", result);
}
console.log(
  "PASS malformed and unrelated responses, timeout, unambiguous rejection and provider confirmation",
);

// Third-party stores must implement a complete contract before any handoff.
// A missing close operation cannot be discovered after the provider runs.
const results = [];
for (const legacy of [true, false]) {
  const events = [];
  const storage = {
    events,
    async findUnresolved(tool, key) {
      this.events.push(["read", tool, key]);
      return [];
    },
    async reserve(tool, key, conversation) {
      this.events.push(["reserve", tool, key, conversation]);
      return 7;
    },
    async complete(id, status, result) {
      this.events.push(["complete", id, status, result]);
    },
  };
  const old = {
    events,
    offeneUnklare: storage.findUnresolved,
    reserviere: storage.reserve,
    schliesse: storage.complete,
  };
  const adapter = legacy ? old : storage;
  const action = async (id) => {
    events.push(["dispatch", id]);
    return "ok";
  };
  const run = (value) => dispatch("read_fixture", { n: 1 }, 9, action, value);
  for (const id of [
    null,
    undefined,
    0,
    -1,
    "7",
    false,
    1.1,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    const invalid = {
      ...adapter,
      [legacy ? "reserviere" : "reserve"]: async () => id,
    };
    await run(invalid);
    assert.ok(
      !events.some(([event]) => event === "dispatch"),
      "Do not dispatch for reservation " + String(id),
    );
    events.length = 0;
  }
  for (const lookup of [null, "", false, { length: 0 }]) {
    await run({
      ...adapter,
      [legacy ? "offeneUnklare" : "findUnresolved"]: async () => lookup,
    });
    assert.deepEqual(events, []);
  }
  for (const name of legacy
    ? ["offeneUnklare", "reserviere", "schliesse"]
    : ["findUnresolved", "reserve", "complete"]) {
    const incomplete = { ...adapter };
    delete incomplete[name];
    await run(incomplete);
    assert.deepEqual(
      events,
      [],
      "Check all handlers before reading or reserving",
    );
  }
  const lookup = legacy ? "offeneUnklare" : "findUnresolved";
  const denied = await dispatch(
    "read_fixture",
    { n: 1 },
    9,
    action,
    { ...adapter, [lookup]: async () => [{ id: 6 }] },
    legacy
      ? { klaerer: "owner", ort: "actions" }
      : { resolver: "owner", reviewLocation: "actions" },
  );
  assert.match(denied, /owner.*actions/);
  assert.deepEqual(events, []);
  assert.equal(await run(adapter), "ok");
  assert.deepEqual(
    events.map(([event]) => event),
    ["read", "reserve", "dispatch", "complete"],
  );
  assert.deepEqual(events[2], ["dispatch", 7]);
  assert.deepEqual(events[3], ["complete", 7, "erfolgreich", "ok"]);
  results.push([...events]);
  events.length = 0;
  const missingClosure = {
    ...adapter,
    [legacy ? "schliesse" : "complete"]() {
      throw Error("write interrupted");
    },
  };
  assert.equal(JSON.parse(await run(missingClosure)).status, "uncertain");
  assert.equal(events.filter(([event]) => event === "dispatch").length, 1);
  const interruption = Error("network timeout");
  await assert.rejects(
    dispatch(
      "read_fixture",
      {},
      9,
      async () => {
        throw interruption;
      },
      missingClosure,
    ),
    (error) => error === interruption,
  );
}
assert.deepEqual(results[0], results[1]);
console.log(
  "PASS identical store callbacks, ownership, invalid IDs, incomplete stores and interrupted receipts",
);
