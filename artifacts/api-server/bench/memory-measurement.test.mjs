// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanUp } from "./load.mjs";
import { isolate } from "./regression/local-only.mjs";
import * as memory from "./cases/memory.mjs";
isolate();

test("the 16 offline questions exclude the two graph-only fixtures in every denominator", async () => {
  try {
    const report = await memory.lauf();
    const m = report.kennzahlen;
    assert.equal(report.gesamt, 16);
    assert.equal(
      m["DB-Abfragen je Frage"] + m["Raw SQL calls per offline case"],
      m["All database calls per offline case"],
    );
    assert.equal(m["Ranked questions"], 14);
    assert.equal(m["Abstention questions"], 2);
    assert.equal(m["Retraction checks"], 2);
    assert.equal(m["Correct abstention"], 1);
    assert.equal(m["Incorrect first result"], 0);
  } finally {
    cleanUp();
  }
});

const item = { id: "test", erwartet: "blue", beschreibung: "example", widerrufenMuster: "old" };
const hit = (text, id = 1) => ({ text, id, score: 1, kind: "memory" });
const sources = {
  memories: [
    { id: 1, category: "external" },
    { id: 2, category: "personal" },
  ],
  claims: [],
};

test("the source of a hit comes from the record, never the translated display text", () => {
  for (const label of ["unmarked", "external source", "FREMDE QUELLE"]) {
    const rejected = memory.observe(item, [hit(label + " blue")], sources);
    assert.equal(rejected.external, true);
    assert.equal(rejected.outcome, "FAIL");
    assert.equal(
      memory.observe({ ...item, fremdErlaubt: true }, [hit(label + " blue")], sources).outcome,
      "PASS",
    );
    assert.equal(memory.observe(item, [hit(label + " blue", 2)], sources).outcome, "PASS");
  }
  assert.equal(memory.observe(item, [hit("old blue", 2)], sources).outcome, "FAIL");
});

test("abstentions, rank failures, foreign sources and withdrawals have explicit populations", () => {
  const question = { id: "empty", nichtsErwartet: true };
  const rows = [
    memory.observe(item, [hit("old blue")], sources),
    memory.observe({ ...item, widerrufenMuster: null }, [hit("red", 2), hit("blue", 2)], sources),
    memory.observe(question, [], sources),
    memory.observe(question, [hit("blue", 2)], sources),
  ];
  assert.deepEqual(
    rows.map((row) => row.outcome),
    ["FAIL", "PARTIAL", "PASS", "FAIL"],
  );
  const m = memory.measure(rows);
  assert.equal(m["Correct abstention"], 0.5);
  assert.equal(m["Retraction checks"], 1);
  assert.equal(m["Widerrufenes obenauf"], 1);
  assert.equal(m["Fremdquellen-Kontamination"], 0.25);
  assert.equal(m["Incorrect first result"], 1);
  assert.equal(m["Recall@5"], 0.5);
  assert.equal(m.MRR, 0.25);
  assert.equal(memory.measure([rows[2]])["Recall@1"], undefined);
  assert.equal(memory.measure([rows[1]])["Correct abstention"], undefined);
});
