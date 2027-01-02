// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { groundedPreview, ReplyPreview } from "./reply-preview.ts";

const answer = "Es fehlen die Ordner Rechnungen und Gutschriften.";
const follow = "Brauche ich {{Rechnungen}} und {{Gutschriften}} für den Abschluss?";
const trailer = "[[LUKAS_NEXT]]" + follow + "[[/LUKAS_NEXT]]";
const output = answer + "\n" + trailer;

test("no preview bytes in the visible stream at any split, and a fresh round resets the filter", () => {
  const preview = new ReplyPreview(true);
  for (let i = 0; i <= output.length; ++i) {
    preview.reset();
    assert.equal(preview.visible(output.slice(0, i)) + preview.visible(output.slice(i)), answer + "\n");
  }
  preview.reset();
  assert.equal(Array.from(output, c => preview.visible(c)).join(""), answer + "\n");
  const parsed = preview.split(output, "end_turn", true);
  assert.deepEqual(parsed, { content: answer, draft: follow });
  assert.equal(groundedPreview(parsed.draft, parsed.content), "Brauche ich Rechnungen und Gutschriften für den Abschluss?");
  preview.reset();
  assert.equal(preview.visible("Liste [") + preview.visible("1]"), "Liste [1]");
});

test("do not emit partial, duplicate, malformed or intermediate proposals", () => {
  const preview = new ReplyPreview(true);
  assert.deepEqual(preview.split(output, "length", true), { content: answer });
  assert.deepEqual(preview.split(output, "stop", false), { content: answer });
  for (const invalid of [output.slice(0, -3), output + trailer, output + "!", output.replace(follow, "/run example"),
      output.replace(follow, "a".repeat(401)), output.replace(follow, "two\nlines")]) {
    assert.deepEqual(preview.split(invalid, "stop", true), { content: answer });
  }
  assert.deepEqual(preview.split(answer, "stop", true), { content: answer });
  const olderClient = new ReplyPreview(false);
  assert.deepEqual(olderClient.split(output, "stop", true), { content: output });
  assert.equal(olderClient.visible(output), output);
});

test("specific findings must survive the final rewrite and be named separately", () => {
  const result = "Die drei größten Kostentreiber waren **Cache-Schreibzugriffe**, doppelte Websuchen und lange Systemprompts.";
  const draft = "Wie kann ich {{Cache-Schreibzugriffe}}, {{doppelte Websuchen}} und {{lange Systemprompts}} reduzieren?";
  assert.equal(groundedPreview(draft, result), "Wie kann ich Cache-Schreibzugriffe, doppelte Websuchen und lange Systemprompts reduzieren?");
  assert.equal(groundedPreview(draft, result.replace("doppelte Websuchen", "Dateiuploads")), undefined);
  assert.equal(groundedPreview("Optimiere die drei größten Kostentreiber.", result), undefined);
  assert.equal(groundedPreview("Optimiere {{die drei größten Kostentreiber}}.", result), undefined);
  assert.equal(groundedPreview("Optimiere die drei Kostentreiber in {{PR #42}}.", "PR #42. " + result), undefined);
  assert.equal(groundedPreview("Erklär mir {{Cache-Schreibzugriffe}} und {{erfundene Kosten}}.", result), undefined);
  assert.equal(groundedPreview("Erklär mir {{System}}.", result), undefined);
  assert.equal(groundedPreview("Wie senke ich {{doppelte Websuchen}} und {{lange Systemprompts}?", result), undefined);
  assert.equal(groundedPreview("Erkläre {{doppelte Websuchen}} " + "x".repeat(225), result), undefined);
});

test("use a concrete failure without inventing a root cause", () => {
  const result = "Computer startup returned HTTP 429. The cause is still unknown.";
  assert.equal(groundedPreview("What triggered {{HTTP 429}} during {{computer startup}}?", result),
    "What triggered HTTP 429 during computer startup?");
  assert.equal(groundedPreview("Why did {{HTTP 429}} follow {{pool exhaustion}}?", result), undefined);
});
