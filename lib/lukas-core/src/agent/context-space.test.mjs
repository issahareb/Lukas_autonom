// SPDX-License-Identifier: Apache-2.0
import test from "node:test";
import assert from "node:assert/strict";
import { contextIndex, goalReferences, originalPart, originalRequest } from "./context-space.ts";

test("document evidence wins over project tags, transcript provenance wins over quotes", () => {
  const body = "Finale Vorlagen für Ziel #10, geprüft gegen Firmenwissen #13/#14.\nVORLAGE 1: E-MAIL\nBetreff: Website";
  for (const [text, category, expected] of [
    [body, "project", "document"], [body, "conversation", "conversation"],
    ["Ich bevorzuge kurze Antworten.", "preference", "personal"],
    ["Projektstand Orion", "external", "project"], ["Nur für diese Aufgabe auf Englisch", "", "working"],
    ["Gestern habe ich angerufen", "personal", "diary"], ["Unsere Preise gelten ab Mai.", "work", "company"],
    ["Unbekannte Quelle", "external", "unsorted"],
  ]) assert.equal(contextIndex(text, category).contextSpace, expected);
  assert.deepEqual(contextIndex(body, "project", ["Ziel10","Vorlagen"]).goalRefs, [10]);
  assert.deepEqual(goalReferences("PR #9, Ziel #10a, Goal 20, Ziel #10, Ziel #100"), [20,10,100]);
});

test("verbatim slices retain emoji, whitespace and every line", () => {
  const text = "a📄\n\nTitel\t\n ";
  let next = "original:4", assembled = "";
  while (next) {
    const {id, offset} = originalRequest(next);
    const part = JSON.parse(originalPart(text, id, offset, 2));
    assembled += part.text;
    next = part.next;
  }
  assert.equal(assembled, text);
  assert.equal(originalRequest("original:0"), undefined);
});
