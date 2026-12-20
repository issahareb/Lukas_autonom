// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash, randomUUID } from "node:crypto";
import { stabil as stable, purchaseEffect } from "./action-ledger.ts";

const fingerprint = (tool: string, input: Record<string, unknown>) =>
  createHash("sha256")
    .update(stable([tool, input]))
    .digest("hex");

type Effect = "email" | "sms" | "call" | "callback" | "order" | "clickup";
type Outcome =
  | "accepted"
  | "delivered"
  | "started"
  | "scheduled"
  | "applied"
  | "partial"
  | "cancelled"
  | "unknown"
  | "proposed";
type Facts = { reference: string; destination: string; status: Outcome };
export type Evidence = Facts &
  (
    | { kind: "email" | "sms" | "call" | "clickup" }
    | { kind: "callback"; due?: string }
    | {
        kind: "order";
        sku: string;
        quantity: number;
        unit: string;
        amountMinor: number;
        currency: string;
        account: string;
      }
  );
export type Receipt = Readonly<
  Evidence & {
    version: 1;
    task: string;
    actor: string;
    step: string;
    inputVersion: string;
    observedAt: number;
    expiresAt: number;
  }
>;
export type RecordEvidence = (proof: Evidence) => void;

const kinds: Readonly<Record<string, Effect>> = Object.freeze({
  email_send: "email",
  send_sms: "sms",
  ruf_an: "call",
  plane_rueckruf: "callback",
  storniere_rueckruf: "callback",
  propose_clickup_task: "clickup",
  clickup_task: "clickup",
});
const accepted = new Set(["accepted", "delivered"]);
const clean = (s: unknown): s is string =>
  typeof s === "string" && s.trim().length > 0 && s.length <= 512 && !/[\u0000-\u001f\u007f]/.test(s);
const restricted = (s: unknown) => clean(s) && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(s);
const number = (s: string) => s.replace(/[\s./()-]/g, "").replace(/^00/, "+");

function matches(tool: string, input: Record<string, unknown>, proof: Evidence) {
  if (!clean(proof.destination) || !clean(proof.reference)) return false;
  const type = purchaseEffect(tool, input) ? "order" : kinds[tool];
  if (proof.kind !== type) return false;
  const incomplete = ["partial", "unknown", "cancelled"].includes(proof.status);
  if (proof.kind === "order") {
    const order = (tool === "mcp_call" ? input.args : input) as Record<string, unknown> | undefined;
    return (
      (proof.status === "applied" || incomplete) &&
      !!order &&
      [proof.sku, proof.unit, proof.destination, proof.account, proof.reference].every(restricted) &&
      Number.isSafeInteger(proof.quantity) &&
      proof.quantity > 0 &&
      Number.isSafeInteger(proof.amountMinor) &&
      proof.amountMinor >= 0 &&
      /^[A-Z]{3}$/.test(proof.currency) &&
      (["sku", "unit", "quantity", "amountMinor", "currency"] as const).every((k) => order[k] === proof[k])
    );
  }
  if (proof.kind === "email") {
    const mailboxes = (s: string) =>
      Array.from(
        new Set((s.match(/[^\s,;<>()[\]"|@]+@[^\s,;<>()[\]"|@]+/g) ?? []).map((x) => x.toLowerCase())),
      ).sort();
    const actual = mailboxes(proof.destination),
      expected = mailboxes(String(input.to ?? ""));
    return (
      (incomplete || accepted.has(proof.status)) &&
      actual.length > 0 &&
      actual.every((x) => expected.includes(x)) &&
      (incomplete || actual.length === expected.length)
    );
  }
  if (proof.kind === "clickup")
    return (
      restricted(proof.reference) &&
      input.list_id === proof.destination &&
      (incomplete || proof.status === (tool === "propose_clickup_task" ? "proposed" : "applied"))
    );
  if (tool === "storniere_rueckruf")
    return proof.status === "cancelled" && proof.reference === input.id && proof.destination === input.id;
  const dial = number(proof.destination);
  if (!/^\+[1-9]\d{5,14}$/.test(dial)) return false;
  const target = number(String(tool === "send_sms" ? input.an : (input.nummer ?? input.ziel ?? "")));
  // Local numbers and named contacts are resolved by the native adapter.
  if (target.startsWith("+") && target !== dial) return false;
  if (incomplete) return true;
  if (proof.kind === "sms") return accepted.has(proof.status);
  if (proof.kind === "call") return proof.status === "started";
  return (
    proof.kind === "callback" &&
    proof.status === "scheduled" &&
    !!proof.due &&
    Number.isFinite(Date.parse(proof.due))
  );
}

/** Per invocation, in memory only. Neither JSON nor a provider-supplied step
 * is a capability. Adapters stage data and the dispatcher commits only after
 * the enclosing action has durably closed. No payloads or credentials leave
 * the invocation. */
export function createReceiptBook({
  task,
  actor,
  now = Date.now,
}: {
  task: string;
  actor: string;
  now?: () => number;
}) {
  if (!clean(task) || !clean(actor)) throw Error("Receipt scope is required");
  const items = new Set<Receipt>();
  const valid = (r: Receipt) => {
    const at = now();
    return items.has(r) && r.task === task && r.actor === actor && r.observedAt <= at && at < r.expiresAt;
  };
  function begin(tool: string, source: Record<string, unknown>) {
    const input = structuredClone(source);
    const step = randomUUID(),
      inputVersion = fingerprint(tool, input);
    let entry: Receipt | undefined;
    let closed = false;
    const discard = () => {
      closed = true;
      entry = undefined;
    };
    const record: RecordEvidence = (raw) => {
      if (closed || entry || !matches(tool, input, raw)) return discard();
      const observedAt = now();
      entry = Object.freeze({
        ...raw,
        version: 1 as const,
        step,
        inputVersion,
        task,
        actor,
        observedAt,
        expiresAt: observedAt + 15 * 60_000,
      });
    };
    const commit = () => {
      if (closed || !entry || fingerprint(tool, source) !== inputVersion) {
        discard();
        return;
      }
      closed = true;
      if (entry.kind === "callback" && entry.status === "cancelled") {
        for (const old of items)
          if (old.kind === "callback" && old.reference === entry.reference) items.delete(old);
      }
      items.add(entry);
      return entry;
    };
    return Object.freeze({ record, commit, discard });
  }
  return Object.freeze({ begin, valid, current: () => Object.freeze([...items].filter(valid)) });
}
export type ReceiptBook = ReturnType<typeof createReceiptBook>;
