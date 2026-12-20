// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { loadModule, cleanUp } from "../load.mjs";
const level = await loadModule("../../lib/lukas-core/src/agent/memory-relevance.ts");
const refs = await loadModule("../../lib/lukas-core/src/agent/work-references.ts");
after(cleanUp);

// Frozen on 6dc63e2 before parsing the query once per search. This digest
// covers 128 questions, 32 candidates per question, four measures per pair,
// extracted words and typed work references. No network or provider is used.
test("batched relevance preserves the full reference result including typed IDs", () => {
  const terms = [
    "",
    "16",
    "Alice",
    "Alice’s vehicle",
    "Schlüter",
    "Schlu\u0308ter",
    "Crédit",
    "Projekt 15",
    "Die Antwort",
    "How can I",
    "🌴",
    "مشروع",
    "请查阅",
    "#77",
    "PR 3",
    "PR 34",
    "Issue #3",
    "PR #3 (https://github.com/x/y/pull/3)",
    "https://github.com/a/b/issues/3",
    "ship",
    "Lumen",
    "https://github.com/a/y/pull/3",
    "Übernahme",
    "Mira",
    "ISO 2026-03-15",
    "client@sample.test",
    "١٢٣",
    "إجراء",
    "абвг",
    "PR #030",
    "4.1",
  ];
  const projects = [
    { id: "a", titel: "Lumen", aliases: ["Lumen", "Crédit"] },
    { id: "b", titel: "Mira", aliases: ["Mira", "vehicle"] },
  ];
  const find = (s) => projects.filter((p) => p.aliases.some((a) => s.toLowerCase().includes(a.toLowerCase())));
  let i = 0,
    fresh = 0,
    r = 0x9ae21f87;
  const next = () => {
    r = (Math.imul(r, 1664525) + 1013904223) >>> 0;
    return r / 4294967296;
  };
  const sentence = () =>
    Array.from({ length: 1 + Math.floor(next() * 6) }, () => terms[Math.floor(next() * terms.length)]).join(
      next() > 0.1 ? " " : " / ",
    );
  const h = createHash("sha256");
  for (let n = 0; n < 128; n++) {
    const q = sentence(),
      docs = Array.from({ length: 32 }, sentence);
    const idf = level.seltenheit(q, docs);
    const context = level.prepareMemoryQuery(q, find);
    const preparedWeights = context.rarity(docs);
    const words = level.queryWords(q),
      work = refs.workReferences(q);
    assert.deepEqual(context.words, words);
    for (const d of docs) {
      const values = [
        level.lexicalRelevance(q, d, find),
        level.lexicalRelevance(q, d, find, idf),
        level.relevantEnough(q, d, 0, find),
        level.relevantEnough(q, d, 0.9, find),
      ];
      h.update(JSON.stringify([q, d, words, work, refs.workReferences(d), values]));
      const prepared = [
        context.score(d),
        context.score(d, preparedWeights),
        context.accepts(d),
        context.accepts(d, 0.9),
      ];
      assert.deepEqual(prepared, values);
      fresh++;
      i++;
    }
  }
  const digest = h.digest("hex");

  assert.equal(i, 4096);
  assert.equal(fresh, 4096);
  assert.equal(digest, "137f4d3cfb7e71f077ec0c24f96757f399460d74f16b36ac696f4777012d9248");
});

test("interleaved searches keep project aliases, work IDs and scores isolated", () => {
  const query = "https://github.com/account/repo/pull/42";
  const notes = ["PR 420", query, "https://github.com/other/repo/pull/42"];
  const first = level.prepareMemoryQuery(query);
  const other = level.prepareMemoryQuery("Issue 42");
  assert.equal(first.accepts(notes[0], 1), false);
  assert.equal(first.accepts(notes[2], 1), false);
  assert.equal(first.accepts(notes[1]), true);
  assert.equal(other.accepts(notes[1], 1), false);
  assert.equal(other.accepts("Issue 42"), true);
  assert.equal(first.accepts("Issue 42", 1), false);
  assert.deepEqual(first.words, level.queryWords(query));
  assert.throws(() => first.words.push("spoof"), TypeError);
});

test("project identities are resolved only once per query and never across searches", () => {
  const identities = [{ id: "store", titel: "Beacon", aliases: ["Lighthouse"] }];
  const query = "Beacon lunch appointment";
  let calls = 0;
  const resolve = (text) => {
    if (text === query) calls++;
    return /Beacon|Lighthouse/.test(text) ? identities : [];
  };
  const lookup = level.prepareMemoryQuery(query, resolve);
  const independent = level.prepareMemoryQuery(query);
  for (let i = 0; i < 10; i++) {
    assert.equal(lookup.accepts("Lighthouse lunch appointment"), true);
    assert.equal(lookup.accepts("Appointment", 1), false);
    assert.equal(independent.accepts("Appointment", 1), true);
  }
  assert.equal(calls, 1);
});

test("the English provenance label explicitly identifies an external source", async () => {
  const en = await loadModule("src/locales/en.ts");
  const warnings = Object.values(en.libMemoryRetrievalMessages)
    .filter((value) => typeof value === "string" && value.includes("unconfirmed"));
  assert.deepEqual(warnings, [" — EXTERNAL SOURCE, unconfirmed"]);
});
