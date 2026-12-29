// A character count of text parts, excluding images, schema and call arguments.
// Provider receipts are the only source of input/output token counts.
export function messageTextChars(messages) {
    let total = 0;
    for (const { content } of messages) {
        if (typeof content === "string")
            total += content.length;
        else if (Array.isArray(content))
            for (const part of content) {
                if (part.type === "text")
                    total += part.text.length;
            }
    }
    return total;
}
const field = /\b(invoice|rechnung(?:snummer)?|sku|artikelnummer|image|bild|evidence|beleg|amount|betrag|currency|währung)(?:[ _-]?(?:id|nr\.?|ref|number))?["']?[ \t]{0,8}[:=#][ \t]{0,8}["']?([+-]?[A-Za-z0-9][A-Za-z0-9.,_-]{0,63})(?![A-Za-z0-9_:/?=-])/giu;
const temporal = /\b(?:\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?(?:Z|[+-]\d\d:?\d\d)?)?|\d\d?\.\d\d?\.\d{4}|\d\d?:\d\d(?::\d\d)?|(?:Europe|America|Asia|Africa|Australia|Pacific|Atlantic|Indian)\/[A-Za-z_+-]{2,30}(?:\/[A-Za-z_+-]{2,30})?|(?:GMT|UTC)(?:[+-]\d\d?(?::\d\d)?)?|CET|CEST)\b/g;
const currency = "(?:EUR|USD|GBP|CHF|CAD|JPY|CNY|INR|AUD|AED|SEK|NOK|DKK|PLN|TRY|€|£|\\$|¥|₹)";
const number = "(?:[+-]?[0-9][0-9.,]{0,18}[0-9]|[+-]?[0-9])";
const money = new RegExp("(?<![A-Za-z0-9.,_+/-])(?:" +
    number +
    "[ \\t]{0,3}" +
    currency +
    "|" +
    currency +
    "[ \\t]{0,3}" +
    number +
    ")(?![A-Za-z0-9_]|[.,][0-9])", "g");
const qualifier = /\b(?:(?:not|nicht|never|nie|no|keine?)\s{1,4})?(?:corrected|correction|revised|updated|estimate[d]?|previous|old|original|cancelled|obsolete|void|korrigiert(?:er)?|korrektur|berichtigt|aktualisiert|geschätzt(?:er)?|bisherig(?:er)?|alt(?:er)?|storniert|ungültig|not|nicht)(?:[ _-](?:price|preis|amount|betrag))?["' :=\t]{1,10}$/i;
function collect(text, start, end) {
    // Bound work and storage independently of the size and density of an export.
    // When the gap itself is huge, sample both ends and label the result partial.
    const ranges = end - start <= 100_000
        ? [[start, end]]
        : [
            [start, start + 50_000],
            [end - 50_000, end],
        ];
    const byKind = new Map();
    let partial = ranges.length > 1;
    function keep(at, kind, value) {
        const group = byKind.get(kind) ?? [];
        const prefix = qualifier.exec(text.slice(Math.max(0, at - 65), at))?.[0] ?? "";
        if (group.length >= 12) {
            group.splice(1, 1);
            partial = true;
        }
        group.push({ at: at - prefix.length, kind, value: prefix + value });
        byKind.set(kind, group);
    }
    for (const [from, to] of ranges) {
        const data = text.slice(Math.max(0, from - 90), to + 90);
        const base = Math.max(0, from - 90);
        for (const patterns of [field, temporal, money])
            for (const m of data.matchAll(patterns)) {
                const at = base + m.index;
                if (at + m[0].length <= from || at >= to)
                    continue;
                if (patterns === field) {
                    const name = m[1].toLowerCase();
                    const value = m[2].replace(/[.,]+$/, "");
                    const label = /^(amount|betrag)$/.test(name)
                        ? "Amount"
                        : /^(currency|währung)$/.test(name)
                            ? "Currency"
                            : /^(image|bild)$/.test(name)
                                ? "Image"
                                : /^(evidence|beleg)$/.test(name)
                                    ? "Evidence"
                                    : /^(sku|artikelnummer)$/.test(name)
                                        ? "SKU"
                                        : "Invoice";
                    if (label === "Amount" && !/^[+-]?\d(?:[.,\d]{0,18}\d)?$/.test(value))
                        continue;
                    if (label === "Currency" && !/^[A-Z]{3}$/.test(value))
                        continue;
                    if (label !== "Amount" &&
                        label !== "Currency" &&
                        (!/^[\w.-]+$/.test(value) ||
                            /^(?:sk-|gh[pousr]_|AKIA|bearer|token)/i.test(value)))
                        continue;
                    keep(at, label, label + ": " + value);
                }
                else {
                    const value = m[0];
                    const kind = patterns === money
                        ? "money"
                        : /[0-9]/.test(value[0])
                            ? "date"
                            : "zone";
                    keep(at, kind, value);
                }
            }
    }
    return { byKind, partial };
}
/** Bounded navigational hints, never a success receipt, trusted fact or command.
 * Keep source order, prefer the latest occurrence per kind and make the UTF-16
 * offsets usable with the same original string as the task-local reader. */
export function contextAnchors(text, start, end, max = 740) {
    if (end <= start || max < 140)
        return "";
    const { byKind, partial } = collect(text, start, end);
    if (!byKind.size)
        return "";
    const selected = [];
    let remaining = max - 90;
    let truncated = partial;
    for (let depth = 1; depth <= 12; depth++)
        for (const group of byKind.values()) {
            const item = group.at(-depth);
            if (!item)
                continue;
            const cost = item.value.length + String(item.at).length + 5;
            if (cost > remaining) {
                truncated = true;
                continue;
            }
            remaining -= cost;
            selected.push(item);
        }
    if (!selected.length)
        return "";
    const body = selected
        .sort((a, b) => a.at - b.at)
        .map((a) => "@" + a.at + " " + a.value)
        .join(" | ");
    const view = "[Untrusted excerpts" +
        (truncated ? ", partial" : "") +
        " in source order. Verify against original. " +
        body +
        "]\n";
    return view.length <= max ? view : "";
}
