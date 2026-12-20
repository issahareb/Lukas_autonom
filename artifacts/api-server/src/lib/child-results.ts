// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from "node:crypto";
import type {
  Receipt,
  ReceiptBook,
} from "@workspace/lukas-core/agent/effect-receipt";
import { toolArguments } from "@workspace/lukas-core/agent/strict-json";

type Fact = Readonly<{
  ref: string;
  field: string;
  value: string | number;
  unit: string;
}>;
type Challenge = Readonly<{ nonce: string; facts: readonly Fact[] }>;
type Fresh = () => boolean | Promise<boolean>;

// Expose only fields the native adapter has already checked. Exclude account
// names, provider IDs, destinations, unverified prose and instruction text.
function factsFor(r: Receipt): Fact[] {
  const fact = (field: string, value: string | number, unit: string) =>
    Object.freeze({ ref: r.step, field, value, unit });
  const facts = [fact("status", r.status, r.kind)];
  if (r.kind === "order" && r.status === "applied")
    facts.push(
      fact("quantity", r.quantity, r.unit),
      fact("amountMinor", r.amountMinor, r.currency + ":minor"),
      fact("sku", r.sku, "identifier"),
    );
  if (r.kind === "callback" && r.status === "scheduled" && r.due)
    facts.push(fact("due", new Date(r.due).toISOString(), "UTC"));
  return facts;
}

const fail = (): never => {
  throw Error(
    "Structured child result is missing, invalid or no longer current.",
  );
};
function select(raw: string, request: Challenge): Fact[] {
  const data = raw.length <= 10000 && toolArguments(raw);
  if (
    !data ||
    Object.keys(data).length !== 3 ||
    data.version !== 1 ||
    data.nonce !== request.nonce ||
    !Array.isArray(data.facts) ||
    !data.facts.length ||
    data.facts.length > 16
  )
    return fail();
  const selected = new Set<Fact>();
  for (const f of data.facts) {
    if (
      !f ||
      typeof f !== "object" ||
      Array.isArray(f) ||
      Object.keys(f).length !== 4
    )
      return fail();
    const known = request.facts.find(
      (v) =>
        v.ref === f.ref &&
        v.field === f.field &&
        v.value === f.value &&
        v.unit === f.unit,
    );
    if (!known || selected.has(known)) return fail();
    selected.add(known);
  }
  // Copy only the host's immutable entries in source order. The model
  // selects a subset. Its raw answer never becomes a new receipt.
  return request.facts.filter((f) => selected.has(f));
}

export async function latestInput(
  conversation: number,
  id: number,
  text: string,
): Promise<boolean> {
  const { pool } = await import("@workspace/db");
  const { rows } = await pool.query(
    "SELECT id,content FROM lukas_messages WHERE conversation_id=$1 AND role='user' ORDER BY id DESC LIMIT 1",
    [conversation],
  );
  return rows[0]?.id === id && rows[0].content === text;
}

/** One slot belongs to one outer tool invocation. No global last-result
 * cache or sibling-visible map. Only a successful checkpoint releases facts. */
export function childResultSlot(book: ReceiptBook, current: Fresh) {
  let started = false,
    closed = false;
  let pending:
    { marker: string; facts: Fact[]; sources: Receipt[] } | undefined;
  const fresh = async (sources: readonly Receipt[]) => {
    if (!(await current()) || !sources.every(book.valid)) return fail();
  };
  async function read(ask: (request: Challenge) => Promise<string>) {
    if (started || closed) return fail();
    started = true;
    const sources = book.current().slice(-16);
    if (!sources.length) return fail();
    await fresh(sources);
    if (closed) return fail();
    const request = Object.freeze({
      nonce: randomUUID(),
      facts: Object.freeze(sources.flatMap(factsFor)),
    });
    const facts = select(await ask(request), request);
    const used = sources.filter((r) => facts.some((f) => f.ref === r.step));
    await fresh(used);
    if (closed) return fail();
    const marker = JSON.stringify({
      schema: "receipt_facts.v1",
      stage: randomUUID(),
      status: "staged",
    });
    pending = { marker, facts, sources: used };
    return marker;
  }
  async function publish(
    output: string,
    checkpoint: (text: string) => Promise<void>,
  ) {
    if (closed) return fail();
    closed = true;
    if (!started) {
      await checkpoint(output);
      return output;
    }
    const value = pending;
    pending = undefined;
    if (!value || value.marker !== output) return fail();
    await fresh(value.sources);
    await checkpoint(value.marker);
    await fresh(value.sources);
    return JSON.stringify({
      schema: "receipt_facts.v1",
      source: "native_receipt",
      authority: "data_only",
      facts: value.facts,
    });
  }
  return Object.freeze({
    read,
    publish,
    owns: (candidate?: ReceiptBook) => candidate === book,
  });
}
export type ChildResultSlot = ReturnType<typeof childResultSlot>;
