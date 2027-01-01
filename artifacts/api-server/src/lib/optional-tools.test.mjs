// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { enabledAdapters } from "./optional-tools.ts";
assert.deepEqual([...enabledAdapters(undefined)],["github","trading"]);
assert.deepEqual([...enabledAdapters("none")],[]);
assert.deepEqual([...enabledAdapters("trading")],["trading"]);
assert.deepEqual([...enabledAdapters("github, trading")],["github","trading"]);
for (const raw of ["", "github,github", "none,trading", "unknown", "constructor", "../plugin"])
  assert.throws(() => enabledAdapters(raw));
