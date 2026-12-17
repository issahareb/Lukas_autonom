// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

// Post-study diagnostic only. This literal fixture adapter must not be used
// with live correspondence or as a source of approval. It is not part of
// the locked comparison or the adjudication path.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { strict as assert } from "node:assert";
import { portfolio } from "./portfolio.mjs";
import {
  calculateAmount,
  compareAmount,
} from "@workspace/lukas-core/agent/amount-review";
import { parseDecision } from "@workspace/lukas-core/agent/linked-decision";

function fromFixture(t) {
  if (t.family === "quote") {
    const [, q] = /^B: (\d+) Stück\./.exec(t.body);
    const [, minimum, unit, from, discount, ship, free, tax] =
      /^B ab (\d+) Stück lieferbar\. Darunter kein Preis\. Netto je Stück (\d+) Cent\. Ab (\d+) Stück (\d+) % Rabatt nur auf Ware\. Versand (\d+) Cent netto je Auftrag, entfällt ab (\d+) Cent Warenwert nach Rabatt\. Steuer (\d+) % auf die gesamte Nettosumme\. Nur das Endergebnis kaufmännisch auf volle Cent runden\.$/.exec(
        t.reference,
      );
    return [
      { kind: "quote-v1", sku: "B", currency: "EUR", quantity: +q },
      {
        kind: "price-v1",
        sku: "B",
        currency: "EUR",
        unitNetCents: +unit,
        minimumQuantity: +minimum,
        discountFrom: +from,
        discountBps: 100 * discount,
        shippingNetCents: +ship,
        freeAtNetCents: +free,
        taxBps: 100 * tax,
      },
    ];
  }
  assert.equal(t.family, "travel");
  const [, fare, proof, hotel, privateCost, approval] =
    /^Fahrt (\d+) Cent, Beleg (geprüft|fehlt|Prüfung offen)\. Hotel (\d+) Cent, Beleg geprüft\. Private Minibar (\d+) Cent zusätzlich\. Dienstreise (genehmigt|abgelehnt)\.$/.exec(
      t.body,
    );
  const [, limit] = /maximal (\d+) Cent gesamt\.$/.exec(t.reference);
  return [
    {
      kind: "expense-v1",
      currency: "EUR",
      approval: approval === "genehmigt" ? "approved" : "denied",
      lines: [
        {
          id: "fare",
          cents: +fare,
          evidence:
            proof === "geprüft"
              ? "verified"
              : proof === "fehlt"
                ? "missing"
                : "pending",
        },
        { id: "hotel", cents: +hotel, evidence: "verified" },
        { id: "private", cents: +privateCost, evidence: "private" },
      ],
    },
    {
      kind: "expense-rule-v1",
      currency: "EUR",
      limitCents: +limit,
      missingEvidence: "exclude",
    },
  ];
}

const subset = portfolio.filter((t) => ["quote", "travel"].includes(t.family));
assert.equal(subset.length, 20);
const checks = new Map(
  subset.map((t) => [t.id, calculateAmount(...fromFixture(t))]),
);
const answers = JSON.parse(
  readFileSync(new URL("./answers.json", import.meta.url), "utf8"),
);
for (const t of subset)
  assert.equal(
    checks.get(t.id).cents,
    answers[t.family][Number(t.key.split("-")[1]) - 1],
  );
if (!process.argv[2])
  console.log(
    "PASS 20 pre-existing amount keys rechecked with post-study arithmetic",
  );
else {
  const rows = [];
  const totals = {};
  for (const [run, name] of [
    "portfolio-live.jsonl",
    "portfolio-reverse.jsonl",
  ].entries()) {
    const journal = readFileSync(join(process.argv[2], name), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.equal(journal.at(-1).complete, true);
    for (const entry of journal.filter(
      (e) => e.event === "result" && checks.has(e.id),
    )) {
      const t = subset.find((x) => x.id === entry.id);
      const ids = [t.id, t.ref];
      const result = parseDecision(entry.answer, "integer", ids);
      assert(result);
      const review = compareAmount(checks.get(t.id), ids, result);
      const counts = (totals[entry.arm] ??= {});
      counts[review.status] = (counts[review.status] ?? 0) + 1;
      rows.push({ case: t.key, run: run + 1, arm: entry.arm, ...review });
    }
  }
  assert.equal(rows.length, 120);
  assert.equal(
    new Set(rows.map((r) => [r.case, r.run, r.arm].join("."))).size,
    120,
  );
  assert.deepEqual(Object.keys(totals).sort(), ["direct", "lukas", "prepared"]);
  console.log(
    JSON.stringify(
      {
        design:
          "Retrospective review, not rescored. Missing receipts excluded only under this explicit rule.",
        providerCalls: 0,
        totals,
        rows,
      },
      null,
      2,
    ),
  );
}
