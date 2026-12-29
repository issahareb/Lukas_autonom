// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

/** Advisory only. Previews never grant authority or supply execution arguments. */
export type Criteria = { domain: string; merchant: string; account: string; limit: string };
type Row = { tool: string; riskTier: string; argumentsPreview: string };

export function euroCents(value: string): number | null {
  const match = /^(0|[1-9][0-9]{0,6})(?:[.,]([0-9]{1,2}))?$/.exec(value);
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return cents > 0 ? cents : null;
}

const identifier = (v: unknown): v is string =>
  typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(v);
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const positive = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

export function matchesPreview(row: Row, rule: Criteria): boolean {
  if (row.tool === "email_send" && row.riskTier === "R2") {
    // Match only the native single-recipient format, never a body reference or a CC list.
    const mail = /^An: {6}([a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*)@([a-z0-9.-]+)\nBetreff: [^\r\n]*\n\n/i.exec(row.argumentsPreview);
    return !!mail && mail[1].length <= 64 && rule.domain.length <= 253 &&
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(rule.domain) &&
      mail[2].toLowerCase() === rule.domain.toLowerCase();
  }
  const cap = euroCents(rule.limit);
  if (!cap || !identifier(rule.merchant) || !identifier(rule.account) ||
      row.riskTier !== "R3" || !row.tool.startsWith("mcp__")) return false;
  let input: unknown;
  try { input = JSON.parse(row.argumentsPreview); } catch { return false; }
  if (!object(input) || input.afterSource !== false || !object(input.provider) || !object(input.order)) return false;
  const {provider,order} = input;
  return provider.version === 2 && provider.tool === "order" && identifier(provider.server) &&
    row.tool === `mcp__${provider.server}__order` &&
    provider.merchant === rule.merchant && provider.account === rule.account &&
    order.currency === "EUR" && positive(order.amountMinor) && order.amountMinor <= cap &&
    identifier(order.sku) && identifier(order.unit) && positive(order.quantity) &&
    (order.memo === undefined || (typeof order.memo === "string" && order.memo.length <= 500)) &&
    Object.keys(order).every(k => ["amountMinor","currency","sku","quantity","unit","memo"].includes(k));
}
