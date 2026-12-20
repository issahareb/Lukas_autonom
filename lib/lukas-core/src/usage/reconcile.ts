// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// An observation is never proof of a charge. Keep invoices, provider reports,
// common-price estimates, infrastructure and outstanding holds independent.
type Unit = number | null;
export type TokenBuckets = { fresh: Unit; read: Unit; write: Unit; output: Unit };
type Kind = "model" | "helper" | "retry" | "judge" | "tool" | "infrastructure";
export type RequestCharge = {
  taskId: string; jobId: string; attemptId: string; account: string | null;
  route: string; requestId: string | null; kind: Kind; status: string;
  usage: TokenBuckets | null; billedMicros: Unit; reportedMicros: Unit;
  normalizedMicros: Unit; estimatedMicros: Unit; heldMicros: Unit;
};
type StoredCall = {
  id: string; rootId: string; auftragId: string; provider: string; model: string;
  quelle: string; phase: string; status: string; eingabe: Unit; ausgabe: Unit;
  cacheLesen: Unit; cacheSchreiben: Unit;
  nachweis: { requestId?: string; accountRef?: string; heldMicros?: number; usage?: Record<string,unknown> } | null;
};

const units = ["fresh","read","write","output"] as const;
const amounts = ["billedMicros","reportedMicros","normalizedMicros","estimatedMicros","heldMicros"] as const;
const valid = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const present = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
function sum(values: readonly Unit[]): Unit {
  let total = 0;
  if (!values.length) return null;
  for (const value of values) {
    if (value == null) return null;
    if (!valid(value) || !valid(total += value)) throw RangeError("Invalid or overflowing usage amount");
  }
  return total;
}

/** Integer micro-USD per million tokens, rounded once at the request boundary. */
export function normalizedPrice(tokens: TokenBuckets, rates: TokenBuckets): Unit {
  let price = 0n;
  for (const key of units) {
    const quantity = tokens[key], rate = rates[key];
    if (!valid(quantity) || !valid(rate)) return null;
    price += BigInt(quantity) * BigInt(rate);
  }
  const rounded = Number((price + 500_000n) / 1_000_000n);
  return valid(rounded) ? rounded : null;
}

export function safeRequestId(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(value)
    && !/^(?:sk-|xai-|bearer|gh[pousr]_|github_pat_)/i.test(value) ? value : undefined;
}

export function requestIdFrom(headers?: Pick<Headers, "get">): string | undefined {
  if (typeof headers?.get !== "function") return;
  const ids = new Set(["x-request-id","request-id","x-amzn-requestid"].map(key=>headers.get(key)).filter(Boolean));
  return ids.size === 1 ? safeRequestId([...ids][0]) : undefined;
}

function providerCost(receipt?: Record<string,unknown>): Unit {
  const values = [receipt?.cost,receipt?.cost_usd].filter(v=>v!=null);
  const cost = values[0];
  if (typeof cost !== "number" || cost < 0 || !values.every(v=>v===cost)) return null;
  const result = Math.round(cost * 1_000_000);
  return valid(result) ? result : null;
}

/** v2 database reader. Missing identities, cache buckets and invoice data
 * remain unknown. A response object ID alone is not a request ID. */
export function storedRequests(calls: readonly StoredCall[]): RequestCharge[] {
  return calls.map(c => {
    const proof = c.nachweis;
    const tokens = { fresh:c.eingabe, output:c.ausgabe, read:c.cacheLesen,
      write:c.provider==="openai" && c.cacheSchreiben == null ? 0 : c.cacheSchreiben };
    return {
      taskId:c.rootId, jobId:c.auftragId, attemptId:c.id,
      account:proof?.accountRef ?? null, route:JSON.stringify([c.provider,c.model]),
      requestId:safeRequestId(proof?.requestId) ?? null,
      kind:["fallback","nachschlag"].includes(c.phase) ? "retry" :
        c.quelle==="unteragent" ? "helper" : c.phase==="judge" ? "judge" : "model",
      status:c.status, usage:units.every(key=>valid(tokens[key])) ? tokens : null,
      billedMicros:null, reportedMicros:providerCost(proof?.usage),
      normalizedMicros:null, estimatedMicros:null, heldMicros:valid(proof?.heldMicros) ? proof.heldMicros : null,
    };
  });
}

// Never use overlapping time windows for attribution. Different attempts with
// one provider ID are an allocation conflict, not a cheap second success.
export function matchRequests(rows: readonly RequestCharge[]) {
  const attempts = new Map<string,number>(), requests = new Map<string,number>();
  const seen = new Set<string>(), conflicts = new Set<number>(), retained: number[] = [];
  for (const [index,row] of rows.entries()) {
    if (![row.taskId,row.jobId,row.attemptId,row.route,row.status].every(present)) throw Error("Missing attempt context");
    if (amounts.some(k=>row[k]!==null && !valid(row[k]))) throw RangeError("Unsafe monetary amount");
    if (row.usage && units.some(k=>row.usage![k]!==null && !valid(row.usage![k]))) throw RangeError("Unsafe token count");
    const entry = JSON.stringify([row.account,row.route,row.requestId,row.taskId,row.jobId,row.attemptId,
      row.kind,row.status,...units.map(k=>row.usage?.[k]),...amounts.map(k=>row[k])]);
    if (seen.has(entry)) continue;
    seen.add(entry);
    retained.push(index);
    const register = (map: Map<string,number>,key: string) => {
      const earlier = map.get(key);
      if (earlier != null) { conflicts.add(earlier); conflicts.add(index); }
      else map.set(key,index);
    };
    register(attempts,JSON.stringify([row.account,row.attemptId]));
    if (present(row.account) && present(row.requestId)) {
      register(requests,JSON.stringify([row.account,row.route,row.requestId]));
    }
  }
  return {retained, conflicts};
}

function totals(rows: RequestCharge[], conflict: boolean) {
  const attempts=rows.filter(r=>r.kind!=="infrastructure");
  const infrastructure=rows.filter(r=>r.kind==="infrastructure");
  const tokens=conflict ? null : sum(attempts.map(r=>r.kind==="tool" && !r.usage ? 0 :
    r.usage ? sum(units.map(k=>r.usage![k])) : null));
  const price = (key: typeof amounts[number]) => conflict ? null : sum(attempts.map(r=>r[key]));
  const unlinked=rows.filter(r=>!present(r.account)||!present(r.requestId)).length;
  const heldMicros=conflict ? null : sum(rows.map(r=>r.heldMicros));
  const billedMicros=price("billedMicros");
  const infraMicros=conflict ? null : sum(infrastructure.map(r=>r.billedMicros));
  return {tokens, billedMicros, normalizedMicros:price("normalizedMicros"), reportedMicros:price("reportedMicros"),
    estimatedMicros:price("estimatedMicros"), infraMicros, heldMicros, unlinked,
    unknownBills:rows.filter(r=>r.billedMicros===null).length, attempts:attempts.length,
    savingsEligible:!unlinked && !conflict && tokens!==null && billedMicros!==null && heldMicros===0 &&
      (!infrastructure.length || infraMicros!==null)};
}

export function reconcileRequests(rows: readonly RequestCharge[]) {
  const {retained,conflicts}=matchRequests(rows);
  const grouped=new Map<string,RequestCharge[]>(), disputed=new Set<string>();
  for (const index of retained) {
    const row=rows[index];
    if (conflicts.has(index)) disputed.add(row.taskId);
    if (!grouped.has(row.taskId)) grouped.set(row.taskId,[]);
    grouped.get(row.taskId)!.push(row);
  }
  return {...totals(retained.map(i=>rows[i]),conflicts.size>0),
    conflicts:conflicts.size, replays:rows.length-retained.length,
    byTask:[...grouped.keys()].sort().map(taskId=>({taskId,...totals(grouped.get(taskId)!,disputed.has(taskId))}))};
}

type InvoiceItem = Pick<RequestCharge,"account"|"route"|"attemptId"|"requestId"|"billedMicros"> & {currency:"USD"};

/** Match operator-supplied invoice evidence offline. Never infer a refund,
 * substitute a common price or mutate the live spending account. */
export function matchInvoices(rows: readonly RequestCharge[], invoices: readonly InvoiceItem[]) {
  const key = (item: InvoiceItem | RequestCharge) =>
    JSON.stringify([item.account,item.route,item.requestId,item.attemptId]);
  const { retained,conflicts } = matchRequests(rows);
  if (conflicts.size) throw Error("Resolve conflicting request observations before matching invoices");
  const observed = new Map(retained.map(index=>[key(rows[index]),rows[index]]));
  const charges = new Map<string,number>();
  for (const invoice of invoices) {
    if (!present(invoice.account) || !present(invoice.requestId) || !valid(invoice.billedMicros)
        || invoice.currency !== "USD") throw Error("Invalid invoice entry");
    const id = key(invoice);
    const row = observed.get(id);
    if (!row) throw Error("No matching provider attempt");
    const previous = charges.get(id) ?? row.billedMicros;
    if (previous != null && previous !== invoice.billedMicros) throw Error("Conflicting invoice amounts");
    charges.set(id,invoice.billedMicros);
  }
  const summary = reconcileRequests(rows.map(row=>({...row, billedMicros:charges.get(key(row)) ?? row.billedMicros})));
  return {...summary, invoiceReplays:invoices.length-charges.size, matchedInvoices:charges.size};
}
