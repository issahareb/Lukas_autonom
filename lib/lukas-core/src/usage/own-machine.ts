// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
/**
 * A model on the operator's own machine sends no invoice. Its use is counted
 * in tokens. Only addresses that cannot leave the own network qualify. A
 * public address may be a paid relay, so it keeps counting in money.
 */
const NEVER_PUBLIC = /(?:^|\.)(?:localhost|local|lan|internal|home\.arpa|ts\.net)$/;

export function onOwnMachine(base: string | undefined): boolean {
  if (!base || /^(?:true|yes|on|1)$/i.test(process.env.LUKAS_LOCAL_BILLABLE?.trim() ?? "")) return false;
  let host: string;
  try { host = new URL(base).hostname.toLowerCase().replace(/\.$/, ""); } catch { return false; }
  if (host.startsWith("[")) return /^\[(?:::1|f[cd][0-9a-f]{2}:.*|fe[89ab][0-9a-f]:.*)\]$/.test(host);
  const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (ip) {
    const [a, b] = [Number(ip[1]), Number(ip[2])];
    return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127);
  }
  return !host.includes(".") || NEVER_PUBLIC.test(host);
}
