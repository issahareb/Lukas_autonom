// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { ReplyPreview } from "./reply-preview.ts";

const answer = "Zwei Ordner fehlen.";
const follow = "Welche der beiden fehlenden Ablagen brauche ich für den Abschluss?";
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
  assert.deepEqual(preview.split(output, "end_turn", true), { content: answer, text: follow });
  preview.reset();
  assert.equal(preview.visible("Liste [") + preview.visible("1]"), "Liste [1]");
});

test("do not emit partial, duplicate, malformed or intermediate proposals", () => {
  const preview = new ReplyPreview(true);
  assert.deepEqual(preview.split(output, "length", true), { content: answer });
  assert.deepEqual(preview.split(output, "stop", false), { content: answer });
  for (const invalid of [output.slice(0, -3), output + trailer, output + "!", output.replace(follow, "/run example"),
      output.replace(follow, "a".repeat(241)), output.replace(follow, "two\nlines")]) {
    assert.deepEqual(preview.split(invalid, "stop", true), { content: answer });
  }
  assert.deepEqual(preview.split(answer, "stop", true), { content: answer });
  const olderClient = new ReplyPreview(false);
  assert.deepEqual(olderClient.split(output, "stop", true), { content: output });
  assert.equal(olderClient.visible(output), output);
});
