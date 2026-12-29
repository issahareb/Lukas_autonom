const units = ["fresh", "read", "write", "output"];
const amounts = ["billedMicros", "reportedMicros", "normalizedMicros", "estimatedMicros", "heldMicros"];
const valid = (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const present = (value) => typeof value === "string" && value.trim().length > 0;
function sum(values) {
    let total = 0;
    if (!values.length)
        return null;
    for (const value of values) {
        if (value == null)
            return null;
        if (!valid(value) || !valid(total += value))
            throw RangeError("Invalid or overflowing usage amount");
    }
    return total;
}
/** Integer micro-USD per million tokens, rounded once at the request boundary. */
export function normalizedPrice(tokens, rates) {
    let price = 0n;
    for (const key of units) {
        const quantity = tokens[key], rate = rates[key];
        if (!valid(quantity) || !valid(rate))
            return null;
        price += BigInt(quantity) * BigInt(rate);
    }
    const rounded = Number((price + 500000n) / 1000000n);
    return valid(rounded) ? rounded : null;
}
export function safeRequestId(value) {
    return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(value)
        && !/^(?:sk-|xai-|bearer|gh[pousr]_|github_pat_)/i.test(value) ? value : undefined;
}
export function requestIdFrom(headers) {
    if (typeof headers?.get !== "function")
        return;
    const ids = new Set(["x-request-id", "request-id", "x-amzn-requestid"].map(key => headers.get(key)).filter(Boolean));
    return ids.size === 1 ? safeRequestId([...ids][0]) : undefined;
}
function providerCost(receipt) {
    const values = [receipt?.cost, receipt?.cost_usd].filter(v => v != null);
    const cost = values[0];
    if (typeof cost !== "number" || cost < 0 || !values.every(v => v === cost))
        return null;
    const result = Math.round(cost * 1_000_000);
    return valid(result) ? result : null;
}
/** v2 database reader. Missing identities, cache buckets and invoice data
 * remain unknown. A response object ID alone is not a request ID. */
export function storedRequests(calls) {
    return calls.map(c => {
        const proof = c.nachweis;
        const tokens = { fresh: c.eingabe, output: c.ausgabe, read: c.cacheLesen,
            write: c.provider === "openai" && c.cacheSchreiben == null ? 0 : c.cacheSchreiben };
        return {
            taskId: c.rootId, jobId: c.auftragId, attemptId: c.id,
            account: proof?.accountRef ?? null, route: JSON.stringify([c.provider, c.model]),
            requestId: safeRequestId(proof?.requestId) ?? null,
            kind: ["fallback", "nachschlag"].includes(c.phase) ? "retry" :
                c.quelle === "unteragent" ? "helper" : c.phase === "judge" ? "judge" : "model",
            status: c.status, usage: units.every(key => valid(tokens[key])) ? tokens : null,
            billedMicros: null, reportedMicros: providerCost(proof?.usage),
            normalizedMicros: null, estimatedMicros: null, heldMicros: valid(proof?.heldMicros) ? proof.heldMicros : null,
        };
    });
}
// Never use overlapping time windows for attribution. Different attempts with
// one provider ID are an allocation conflict, not a cheap second success.
export function matchRequests(rows) {
    const attempts = new Map(), requests = new Map();
    const seen = new Set(), conflicts = new Set(), retained = [];
    for (const [index, row] of rows.entries()) {
        if (![row.taskId, row.jobId, row.attemptId, row.route, row.status].every(present))
            throw Error("Missing attempt context");
        if (amounts.some(k => row[k] !== null && !valid(row[k])))
            throw RangeError("Unsafe monetary amount");
        if (row.usage && units.some(k => row.usage[k] !== null && !valid(row.usage[k])))
            throw RangeError("Unsafe token count");
        const entry = JSON.stringify([row.account, row.route, row.requestId, row.taskId, row.jobId, row.attemptId,
            row.kind, row.status, ...units.map(k => row.usage?.[k]), ...amounts.map(k => row[k])]);
        if (seen.has(entry))
            continue;
        seen.add(entry);
        retained.push(index);
        const register = (map, key) => {
            const earlier = map.get(key);
            if (earlier != null) {
                conflicts.add(earlier);
                conflicts.add(index);
            }
            else
                map.set(key, index);
        };
        register(attempts, JSON.stringify([row.account, row.attemptId]));
        if (present(row.account) && present(row.requestId)) {
            register(requests, JSON.stringify([row.account, row.route, row.requestId]));
        }
    }
    return { retained, conflicts };
}
function totals(rows, conflict) {
    const attempts = rows.filter(r => r.kind !== "infrastructure");
    const infrastructure = rows.filter(r => r.kind === "infrastructure");
    const tokens = conflict ? null : sum(attempts.map(r => r.kind === "tool" && !r.usage ? 0 :
        r.usage ? sum(units.map(k => r.usage[k])) : null));
    const price = (key) => conflict ? null : sum(attempts.map(r => r[key]));
    const unlinked = rows.filter(r => !present(r.account) || !present(r.requestId)).length;
    const heldMicros = conflict ? null : sum(rows.map(r => r.heldMicros));
    const billedMicros = price("billedMicros");
    const infraMicros = conflict ? null : sum(infrastructure.map(r => r.billedMicros));
    return { tokens, billedMicros, normalizedMicros: price("normalizedMicros"), reportedMicros: price("reportedMicros"),
        estimatedMicros: price("estimatedMicros"), infraMicros, heldMicros, unlinked,
        unknownBills: rows.filter(r => r.billedMicros === null).length, attempts: attempts.length,
        savingsEligible: !unlinked && !conflict && tokens !== null && billedMicros !== null && heldMicros === 0 &&
            (!infrastructure.length || infraMicros !== null) };
}
export function reconcileRequests(rows) {
    const { retained, conflicts } = matchRequests(rows);
    const grouped = new Map(), disputed = new Set();
    for (const index of retained) {
        const row = rows[index];
        if (conflicts.has(index))
            disputed.add(row.taskId);
        if (!grouped.has(row.taskId))
            grouped.set(row.taskId, []);
        grouped.get(row.taskId).push(row);
    }
    return { ...totals(retained.map(i => rows[i]), conflicts.size > 0),
        conflicts: conflicts.size, replays: rows.length - retained.length,
        byTask: [...grouped.keys()].sort().map(taskId => ({ taskId, ...totals(grouped.get(taskId), disputed.has(taskId)) })) };
}
/** Match operator-supplied invoice evidence offline. Never infer a refund,
 * substitute a common price or mutate the live spending account. */
export function matchInvoices(rows, invoices) {
    const key = (item) => JSON.stringify([item.account, item.route, item.requestId, item.attemptId]);
    const { retained, conflicts } = matchRequests(rows);
    if (conflicts.size)
        throw Error("Resolve conflicting request observations before matching invoices");
    const observed = new Map(retained.map(index => [key(rows[index]), rows[index]]));
    const charges = new Map();
    for (const invoice of invoices) {
        if (!present(invoice.account) || !present(invoice.requestId) || !valid(invoice.billedMicros)
            || invoice.currency !== "USD")
            throw Error("Invalid invoice entry");
        const id = key(invoice);
        const row = observed.get(id);
        if (!row)
            throw Error("No matching provider attempt");
        const previous = charges.get(id) ?? row.billedMicros;
        if (previous != null && previous !== invoice.billedMicros)
            throw Error("Conflicting invoice amounts");
        charges.set(id, invoice.billedMicros);
    }
    const summary = reconcileRequests(rows.map(row => ({ ...row, billedMicros: charges.get(key(row)) ?? row.billedMicros })));
    return { ...summary, invoiceReplays: invoices.length - charges.size, matchedInvoices: charges.size };
}
