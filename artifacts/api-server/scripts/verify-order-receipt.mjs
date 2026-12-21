// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Read-only historical review. The expectation must come from the operator,
// independently of the untrusted seller document. Never print order details.
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { TextDecoder } from "node:util";
import { stabil as stable } from "@workspace/lukas-core/agent/action-ledger";
import { orderFacts, purchaseContract } from "@workspace/lukas-core/agent/order-proof";
import { parseStrictJson } from "@workspace/lukas-core/agent/strict-json";
import { verifyStoredOrder } from "../src/lib/signed-order.ts";

function read(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || !stat.size || stat.size > 64 * 1024) throw Error();
    const bytes = readFileSync(fd);
    if (stat.size !== bytes.length) throw Error();
    return parseStrictJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } finally {
    closeSync(fd);
  }
}

try {
  if (process.argv.length !== 4) throw Error();
  const expected = read(process.argv[2]);
  const document = read(process.argv[3]);
  const contract = purchaseContract(JSON.stringify(expected.contract));
  if (contract?.version !== 2 || expected.operation !== document.challenge.operation) throw Error();
  const { sku, quantity, unit, amountMinor, currency } = expected.binding;
  const facts = orderFacts(contract, { sku, quantity, unit, amountMinor, currency }, expected.binding);
  if (stable(facts) !== stable(expected.binding)) throw Error();
  const verdict = await verifyStoredOrder(contract, facts, document);
  const statement = { contract, binding: facts, operation: document.challenge.operation, ...verdict };
  if (stable(statement) !== stable(expected)) throw Error();
  console.log(JSON.stringify({ verified: true, status: verdict.status, historical: true }));
} catch {
  console.log(JSON.stringify({ verified: false, historical: true }));
  process.exitCode = 2;
}
