// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { selectTasks } from "./options.mjs";
import { TASKS } from "./tasks.mjs";
import { SOLUTIONS } from "./solutions.mjs";

test("the smoke runner requires exactly one explicit mode", () => {
  for (const flags of [[], ["--check", "--live"], ["--pruefen", "--live"], ["--chek"], ["--live", "--only", "unknown"]]) {
    assert.throws(() => selectTasks(flags, TASKS));
  }
  assert.equal(selectTasks(["--live"], TASKS).check, false);
  assert.equal(selectTasks(["--check"], TASKS).check, true);
  assert.equal(selectTasks(["--pruefen"], TASKS).check, true);
  assert.deepEqual(selectTasks(["--check", "--only", TASKS[1].id], TASKS).tasks, [TASKS[1]]);
});

test("each smoke fixture has original files, hidden tests and a solution", () => {
  assert.equal(TASKS.length, 7);
  for (const task of TASKS) {
    for (const files of [task.files, task.hidden, SOLUTIONS[task.id]]) assert.ok(Object.keys(files).length);
  }
});
