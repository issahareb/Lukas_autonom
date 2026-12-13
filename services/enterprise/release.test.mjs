import { test } from "node:test";
import assert from "node:assert/strict";
import { switchRelease, cloneSQL } from "./release.mjs";
const old = { release: "a".repeat(40), db: "lukas" },
  next = { release: "b".repeat(40), db: "lukas_r_" + "b".repeat(24) };
for (const fault of [
  "none",
  "verify",
  "ready",
  "clone",
  "start",
  "health",
  "save",
]) {
  test("update " + fault, async () => {
    const log = [];
    const io = Object.fromEntries(
      ["verify", "ready", "stop", "clone", "start", "health", "save"].map(
        (op) => [
          op,
          (s) => {
            log.push(op + (s === old ? " old" : s === next ? " new" : ""));
            if (
              (fault === op && s !== old) ||
              (fault === "ready" && op === "ready")
            )
              throw Error("fault");
          },
        ],
      ),
    );
    if (fault === "none") {
      await switchRelease(old, next, io);
      assert.deepEqual(log.slice(-4), [
        "clone",
        "start new",
        "health new",
        "save new",
      ]);
    } else {
      await assert.rejects(switchRelease(old, next, io), /fault/);
      if (["verify", "ready"].includes(fault)) assert(!log.includes("stop"));
      else assert.deepEqual(log.slice(-3), ["stop", "start old", "health old"]);
    }
  });
}
test("database names", () => {
  assert.throws(() => cloneSQL("lukas", "lukas"));
  assert.throws(() => cloneSQL("lukas;", "lukas_r_" + "b".repeat(24)));
  assert.equal(
    cloneSQL(old.db, next.db),
    "CREATE DATABASE " + next.db + " TEMPLATE lukas",
  );
});
test("approved recovery clones the previous database without overwriting either original", async () => {
  const log = [];
  const io = {
    verify() {},
    ready() {},
    stop() {},
    start() {},
    save() {},
    health() {},
    compareAccess(a, b) {
      log.push([a, b]);
    },
    clone(a, b) {
      log.push([a, b]);
    },
  };
  const restore = "lukas_r_" + "e".repeat(24);
  await switchRelease(old, { ...next, restore }, io);
  assert.deepEqual(log, [
    [old.db, restore],
    [restore, next.db],
  ]);
  io.compareAccess = () => {
    throw Error("changed grants");
  };
  await assert.rejects(
    switchRelease(old, { ...next, restore }, io),
    /changed grants/,
  );
  assert.equal(log.length, 2);
});
