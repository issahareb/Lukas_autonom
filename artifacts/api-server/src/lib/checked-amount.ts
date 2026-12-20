// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libCheckedAmountMessages as localizedCopy } from "../locales/de";

import {
  calculateAmount,
  compareAmount,
  type QuoteItems,
  type ExpenseLines,
  type PriceList,
  type ExpenseRule,
} from "@workspace/lukas-core/agent/amount-review";
import type {
  LinkedCase,
  Reference,
  Order,
  Decision,
} from "@workspace/lukas-core/agent/linked-decision";

// Server-side opt-in only. Both reads must be authorized for the same principal.
// Facts/rules must come from typed application data in the SAME snapshot as
// the displayed body. Never use fields supplied by the model or an email.
export type AmountOrder = {
  scope: string;
  caseId: string;
  signal: AbortSignal;
  readCase: (
    id: string,
    signal: AbortSignal,
  ) => Promise<LinkedCase & { facts: QuoteItems | ExpenseLines }>;
  readReference: (
    id: string,
    signal: AbortSignal,
  ) => Promise<Reference & { rules: PriceList | ExpenseRule }>;
};

export async function runCheckedAmount(order: AmountOrder) {
  return reviewAmountSnapshot(order, async (linked) => {
    const { runLinkedDecision } = await import("./linked-decision");
    return runLinkedDecision(linked, false);
  });
}

export async function reviewAmountSnapshot(
  order: AmountOrder,
  decide: (linked: Order) => Promise<Decision>,
) {
  const { scope, caseId, signal } = order;
  function valid(value: string) {
    return (
      typeof value === "string" &&
      /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,95}$/.test(value)
    );
  }
  function guard(row: Reference, id: string) {
    signal.throwIfAborted();
    if (
      row?.scope !== scope ||
      row.id !== id ||
      typeof row.body !== "string" ||
      !row.body.trim() ||
      row.body.length > 24000
    )
      throw Error("Missing or unauthorized financial source");
    return { scope, id, body: row.body };
  }
  signal.throwIfAborted();
  if (!valid(caseId) || !valid(scope)) throw Error("Invalid financial scope");
  const source = await order.readCase(caseId, signal);
  const first = guard(source, caseId);
  const ref = source.reference;
  if (!valid(ref) || ref === caseId)
    throw Error("Invalid price or expense reference");
  const facts = structuredClone(source.facts);
  const policy = await order.readReference(ref, signal);
  const second = guard(policy, ref);
  const check = calculateAmount(facts, policy.rules);
  const ids: [string, string] = [caseId, ref];
  // Open evidence must stay open. No provider request in that case.
  if (check.cents === null)
    return compareAmount(check, ids, { answer: null, sources: ids });
  const result = await decide({
    scope,
    caseId,
    signal,
    output: "integer",
    question:
      facts.kind === "quote-v1"
        ? localizedCopy.questionWhatTotalPriceIncludingShipping
        : localizedCopy.questionWhatTotalAmountRefundableAmount,
    readCase: async (id) => {
      signal.throwIfAborted();
      if (id !== caseId) throw Error("Invalid case");
      return { ...first, reference: ref };
    },
    readReference: async (id) => {
      signal.throwIfAborted();
      if (id !== ref) throw Error("Invalid reference");
      return { ...second };
    },
  });
  signal.throwIfAborted();
  return compareAmount(check, ids, result);
}
