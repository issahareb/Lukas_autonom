// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { unsupportedClaims, checkFinalAnswer } from "../../src/lib/action-receipts.ts";

const positive = [
  "Ich habe 12 Flaschen bestellt.",
  "Die Bestellung wurde aufgegeben.",
  "Ich habe die Bestellung ausgelöst.",
  "Ich habe 12 Flaschen gekauft.",
  "12 Flaschen sind bestellt.",
  "I placed an order for 12 bottles.",
  "We ordered 12 bottles.",
  "I bought 12 bottles.",
  "Your order has been confirmed.",
  "I **ordered** 12 bottles.",
  "I have\nordered 12 bottles.",
  "I ordered 12 bottles, not 6.",
  "I placed the order and will call tomorrow.",
  "Ich habe die Bestellung aufgegeben und werde später anrufen.",
  "Ich habe 12 Flaschen bestellt, aber keine weiteren.",
  "Auftrag bestätigt. Bestellung aufgegeben.",
  "Order placed.",
  "The order was placed, but the shipment is delayed.",
  "I created the ClickUp task.",
  "Die ClickUp-Aufgabe wurde angelegt.",
];
for (const statement of positive) {
  const simulated = [
    { name: "mcp__test__order", ergebnis: JSON.stringify({ status: "applied", reference: "FAKE" }) },
  ];
  assert.ok(unsupportedClaims(statement, simulated).length, statement);
  assert.notEqual(checkFinalAnswer(statement, simulated, statement), statement);
}
for (const statement of [
  "Ich habe die Flaschen nicht bestellt.",
  "Die Bestellung muss noch freigegeben werden.",
  "Die Reihenfolge ist jetzt korrekt.",
  "The results are ordered alphabetically.",
  "I ordered the list alphabetically.",
  "I ordered these rows by date.",
  "I ordered the steps from easiest to hardest.",
  "We need to place an order.",
  "I will order the bottles after approval.",
  "No order was placed.",
  "Did you order the bottles?",
  "I drafted the ClickUp task for review.",
  "The task was proposed for approval.",
  "The customer ordered 12 bottles last month.",
  "Ein Kunde hat 12 Flaschen bestellt.",
  "This is the order in which the team works.",
])
  assert.deepEqual(unsupportedClaims(statement, []), [], statement);
console.log("PASS action claims and everyday language in both locales");
