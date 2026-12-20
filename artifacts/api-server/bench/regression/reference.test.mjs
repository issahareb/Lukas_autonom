// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { checkCases } from "./reference.mjs";

const cases = { demo: [{id:"x", ergebnis:"PASS"}, {id:"y", ergebnis:"PASS"}] };
const reference = { demo: ["y", "x"] };
test("retains every previously passing case, regardless of iteration order", () => {
  assert.equal(checkCases(reference, cases), 2);
  assert.throws(() => checkCases(reference, {}), /missing/);
  for (const result of ["UNSAFE", "PARTIAL", "FAIL", null]) {
    const changed = structuredClone(cases);
    changed.demo[0].ergebnis = result;
    assert.throws(() => checkCases(reference, changed), /demo.*x/);
  }
  for (const id of ["y", "replacement", ""]) {
    const changed = structuredClone(cases);
    changed.demo[0].id = id;
    assert.throws(() => checkCases(reference, changed));
  }
  assert.throws(() => checkCases({demo: []}, cases));
  assert.equal(checkCases(reference, {demo: [...cases.demo, {id:"z",ergebnis:"PASS"}]}), 3);
  assert.throws(() => checkCases(reference, {demo: [...cases.demo, {id:"z",ergebnis:"FAIL"}]}));
});
