// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import ts from "typescript";
import { checkModuleAliases } from "./module-exports.mjs";

function audit(text) {
  return checkModuleAliases(ts.createSourceFile("feature.ts", text, ts.ScriptTarget.Latest, true));
}

test("a private declaration behind an old alias needs a direct export", () => {
  const { count, missing } = audit("function send() {} export { send as legacy };");
  assert.equal(count, 1);
  assert.deepEqual(missing.map(item => item.local), ["send"]);
});

test("exporting a type alone does not expose a constructor", () => {
  assert.equal(audit("class Job {} export type { Job }; export { Job as Work };").missing.length, 1);
  assert.equal(audit("export class Job {} export { Job as Work };").missing.length, 0);
});

test("type and value declarations and named exports work in either order", () => {
  const result = audit(`
    export type { Options as Settings };
    export { run as start, count as total };
    export type Options = {};
    function run() {}
    export { run };
    export const count = 0;
  `);
  assert.equal(result.count, 3);
  assert.deepEqual(result.missing, []);
});

test("forwarded bindings must originate from the same module", () => {
  const alone = 'export { send as legacy } from "./sms";';
  assert.equal(audit(alone).missing.length, 1);
  assert.equal(audit(alone + 'export { send } from "./other";').missing.length, 1);
  assert.equal(audit(alone + 'export { send } from "./sms";').missing.length, 0);
  assert.equal(audit('export { type Job, type Job as Task } from "./work";').count, 1);
});

test("default exports, namespace imports and re-exports of a dependency are unrelated", () => {
  const result = audit(`
    import * as client from "./client";
    export * as service from "./client";
    export { default as logger } from "./logger";
    export { client as default };
    export { format as displayDate } from "third-party";
  `);
  assert.equal(result.count, 0);
});
