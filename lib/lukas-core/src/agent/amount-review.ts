// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

import type { Decision } from "./linked-decision";

/** A separate arithmetic check for operator-authorized, structured EUR records.
 * There is no extraction from free text and no model-defined policy. No branch
 * of this module authorizes a payment, quote, reimbursement or outgoing message. */
export type QuoteItems = {
  kind: "quote-v1";
  currency: "EUR";
  sku: string;
  quantity: number;
};
export type PriceList = {
  kind: "price-v1";
  currency: "EUR";
  sku: string;
  unitNetCents: number;
  minimumQuantity: number;
  discountFrom: number;
  discountBps: number;
  shippingNetCents: number;
  freeAtNetCents: number | null;
  taxBps: number;
};
export type ExpenseLines = {
  kind: "expense-v1";
  currency: "EUR";
  approval: "denied" | "pending" | "approved";
  lines: {
    id: string;
    cents: number;
    evidence: "verified" | "pending" | "missing" | "private" | "rejected";
  }[];
};
export type ExpenseRule = {
  kind: "expense-rule-v1";
  currency: "EUR";
  limitCents: number;
  missingEvidence: "exclude" | "review";
};
export type Calculation =
  | { cents: number; reason: "calculated" | "denied" }
  | {
      cents: null;
      reason:
        | "insufficient-quantity"
        | "evidence-pending"
        | "approval-pending"
        | "missing-evidence";
    };
const scale = 10000n;
function invalid(): never {
  throw new Error("Unusable amount data or unsupported policy");
}
function checkFields(value: unknown, fields: string[]) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== fields.length ||
    !fields.every((k) => Object.hasOwn(value, k))
  )
    invalid();
}
function integer(
  value: number,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
): bigint {
  if (!Number.isSafeInteger(value) || value < min || value > max) invalid();
  return BigInt(value);
}
function id(value: string) {
  if (
    typeof value !== "string" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,95}$/.test(value)
  )
    invalid();
}
function amount(value: bigint): Calculation {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) invalid();
  return { cents: Number(value), reason: "calculated" };
}

export function calculateAmount(
  facts: QuoteItems | ExpenseLines,
  rules: PriceList | ExpenseRule,
): Calculation {
  if (facts?.currency !== "EUR" || rules?.currency !== "EUR") invalid();
  if (facts.kind === "quote-v1" && rules.kind === "price-v1") {
    checkFields(facts, ["kind", "currency", "sku", "quantity"]);
    checkFields(rules, [
      "kind",
      "currency",
      "sku",
      "unitNetCents",
      "minimumQuantity",
      "discountFrom",
      "discountBps",
      "shippingNetCents",
      "freeAtNetCents",
      "taxBps",
    ]);
    id(facts.sku);
    if (facts.sku !== rules.sku) invalid();
    const quantity = integer(facts.quantity, 1);
    const unit = integer(rules.unitNetCents);
    const minimum = integer(rules.minimumQuantity, 1);
    const sourceValue = integer(rules.discountFrom, 1);
    const discount = integer(rules.discountBps, 0, 10000);
    const delivery = integer(rules.shippingNetCents);
    const free =
      rules.freeAtNetCents === null ? null : integer(rules.freeAtNetCents);
    const tax = integer(rules.taxBps, 0, 10000);
    if (quantity < minimum)
      return { cents: null, reason: "insufficient-quantity" };
    // Keep fractions through the threshold check and tax. Round only once.
    const merchandise =
      quantity * unit * (quantity >= sourceValue ? scale - discount : scale);
    const shipping =
      free !== null && merchandise >= free * scale ? 0n : delivery * scale;
    const gross = (merchandise + shipping) * (scale + tax);
    return amount((gross + (scale * scale) / 2n) / (scale * scale));
  }
  if (facts.kind === "expense-v1" && rules.kind === "expense-rule-v1") {
    checkFields(facts, ["kind", "currency", "approval", "lines"]);
    checkFields(rules, ["kind", "currency", "limitCents", "missingEvidence"]);
    const cap = integer(rules.limitCents);
    if (
      !["approved", "denied", "pending"].includes(facts.approval) ||
      !["exclude", "review"].includes(rules.missingEvidence) ||
      !Array.isArray(facts.lines) ||
      !facts.lines.length ||
      facts.lines.length > 100
    )
      invalid();
    const seen = new Set<string>();
    let total = 0n,
      pending = false,
      missing = false;
    for (const entry of facts.lines) {
      checkFields(entry, ["id", "cents", "evidence"]);
      id(entry.id);
      if (seen.has(entry.id)) invalid();
      seen.add(entry.id);
      const n = integer(entry.cents);
      switch (entry.evidence) {
        case "verified":
          total += n;
          break;
        case "pending":
          pending = true;
          break;
        case "missing":
          missing = true;
          break;
        case "private":
        case "rejected":
          break;
        default:
          invalid();
      }
    }
    if (facts.approval === "denied") return { cents: 0, reason: "denied" };
    if (facts.approval === "pending")
      return { cents: null, reason: "approval-pending" };
    if (pending) return { cents: null, reason: "evidence-pending" };
    if (missing && rules.missingEvidence === "review")
      return { cents: null, reason: "missing-evidence" };
    return amount(total < cap ? total : cap);
  }
  return invalid();
}

export function compareAmount(
  check: Calculation,
  ids: readonly [string, string],
  model: Decision,
) {
  id(ids[0]);
  id(ids[1]);
  if (
    ids[0] === ids[1] ||
    ids.length !== 2 ||
    !Array.isArray(model?.sources) ||
    model.sources.length !== 2 ||
    model.sources[0] !== ids[0] ||
    model.sources[1] !== ids[1]
  )
    invalid();
  if (check.cents !== null) integer(check.cents);
  if (model.answer !== null && !Number.isSafeInteger(model.answer)) invalid();
  const status =
    check.cents === null
      ? "open-evidence"
      : model.answer === null
        ? "model-abstained"
        : model.answer === check.cents
          ? "matches"
          : "mismatch";
  return {
    status,
    reviewRequired: true as const,
    modelCents: model.answer as number | null,
    calculatedCents: check.cents,
    reason: check.reason,
    sources: [...ids],
  };
}
