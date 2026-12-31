// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";

// One authenticated API deployment per organization. No client-supplied scope.
export const WALLET_TENANT = process.env.LUKAS_WALLET_TENANT ?? "personal";
if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(WALLET_TENANT)) throw Error("Invalid LUKAS_WALLET_TENANT");

export function walletStamp(rows: ReadonlyArray<{ id: number; revision: string }>): string {
  const versions = rows.map(r => [r.id, r.revision] as const).sort((a,b) => a[0] - b[0]);
  return createHash("sha256").update(JSON.stringify([WALLET_TENANT, versions])).digest("hex");
}

export function needsWalletStamp(tool: string, input: Record<string, unknown>) {
  return (tool === "wallet" && input.aktion === "benutzername") ||
    (tool === "browser_do" && (input.zahlung != null || /\{\{(?:BENUTZER|PASSWORT|KARTE_[A-Z0-9_]+|ADRESSE_[A-Z0-9_]+)\}\}/.test(JSON.stringify(input.schritte ?? []))));
}

// Both sides bind the already approved input, including session, merchant, amount and steps.
// Sort object keys but keep array order. Ignore no fields at the RPC boundary.
export function walletPlanDigest(tenant:string,operation:"tool"|"operate",input:Record<string,unknown>):string {
  const serialized=JSON.stringify([tenant,operation,input],(_key,value)=>
    value && typeof value==="object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])) : value);
  return createHash("sha256").update(serialized).digest("hex");
}
