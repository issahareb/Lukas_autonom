// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
import { parse } from "csv-parse/sync";
export class InvalidReport extends Error {
    code;
    row;
    constructor(code, row = 0) {
        super(code);
        this.code = code;
        this.row = row;
    }
}
const aliases = {
    datum: "date", betrag: "amount", einnahmen: "amount", währung: "currency",
    kampagne: "campaign", kosten: "spend", ausgaben: "spend", klicks: "clicks", abschlüsse: "conversions",
};
function natural(value, row) {
    if (!/^\d{1,9}$/.test(value))
        throw new InvalidReport("NUMBER", row);
    return Number(value);
}
function money(value, row, signed) {
    // Do not infer the meaning of separators in amounts such as 1,000.
    if (!/^-?\d{1,9}([.,]\d{1,2})?$/.test(value) || (!signed && value.startsWith("-")))
        throw new InvalidReport("NUMBER", row);
    const [whole, fraction = ""] = value.replace("-", "").split(/[.,]/);
    return (value.startsWith("-") ? -1 : 1) * (Number(whole) * 100 + Number(fraction.padEnd(2, "0")));
}
export function summarize(feed, raw) {
    if (typeof raw !== "string" || Buffer.byteLength(raw) > 512 * 1024 || raw.includes("\uFFFD"))
        throw new InvalidReport("FILE");
    const header = raw.split(/\r?\n/, 1)[0];
    const delimiter = header.includes(";") ? ";" : header.includes("\t") ? "\t" : ",";
    let records;
    try {
        records = parse(raw, { delimiter, bom: true, trim: true, skip_empty_lines: true, max_record_size: 1024 });
    }
    catch {
        throw new InvalidReport("FILE");
    }
    if (records.length < 2 || records.length > 5001)
        throw new InvalidReport("ROWS");
    const columns = records.shift().map(v => {
        const key = v.toLowerCase();
        return Object.hasOwn(aliases, key) ? aliases[key] : key;
    });
    const required = feed === "revenue" ? ["date", "amount", "currency"] :
        ["date", "campaign", "spend", "clicks", "conversions", "currency"];
    if (columns.length !== required.length || !required.every(key => columns.includes(key)))
        throw new InvalidReport("HEADER");
    let currency = "", cents = 0;
    const days = new Map();
    const seen = new Set();
    const campaigns = new Map();
    records.forEach((values, i) => {
        const row = i + 2;
        const field = (key) => values[columns.indexOf(key)].trim();
        const date = field("date").replace(/^(\d\d)\.(\d\d)\.(\d{4})$/, "$3-$2-$1");
        if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) ||
            new Date(date).toISOString().slice(0, 10) !== date)
            throw new InvalidReport("DATE", row);
        const unit = field("currency").toUpperCase();
        if (!["EUR", "USD", "GBP", "CHF"].includes(unit) || (currency && unit !== currency))
            throw new InvalidReport("CURRENCY", row);
        currency = unit;
        const ads = feed === "campaigns";
        const name = ads ? field("campaign") : "";
        if (ads && (!name || name.length > 100 || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name)))
            throw new InvalidReport("NAME", row);
        const key = date + "/" + name;
        if (seen.has(key))
            throw new InvalidReport("DUPLICATE", row);
        seen.add(key);
        const amount = money(field(ads ? "spend" : "amount"), row, !ads);
        cents += amount;
        days.set(date, (days.get(date) ?? 0) + amount);
        if (ads) {
            const item = campaigns.get(name) ?? { name, cents: 0, clicks: 0, conversions: 0 };
            item.cents += amount;
            item.clicks += natural(field("clicks"), row);
            item.conversions += natural(field("conversions"), row);
            campaigns.set(name, item);
            if (campaigns.size > 200)
                throw new InvalidReport("ROWS");
        }
    });
    const daily = [...days.keys()].sort().map(date => ({ date, cents: days.get(date) }));
    return {
        currency, cents, rows: records.length, from: daily[0].date, to: daily.at(-1).date, daily,
        ...(feed === "campaigns" && { campaigns: [...campaigns.values()].sort((a, b) => b.cents - a.cents) }),
    };
}
