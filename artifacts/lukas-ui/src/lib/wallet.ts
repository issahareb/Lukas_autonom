// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { ToolStep } from "@/components/tool-steps";
import { api } from "@/lib/lukas-api";

export type WalletKind = "anmeldung" | "karte" | "adresse";
export type WalletItem = {
  id: number; art: WalletKind; titel: string; domain: string | null; sitzung: string | null; anzeige: string;
  quelle: "betreiber" | "lukas"; zuletztBenutzt: string | null; updatedAt: string;
};
export type WalletState = { bereit: boolean; code: boolean; browser: boolean; eintraege: WalletItem[] };
export type WalletValues = Record<string, string>;
export type NewAccount = { surface: "lukas-wallet"; id: string; conversationId: number; titel: string; domain: string; benutzer: string; sitzung: string; vorhanden?: string[] };

export const loadWallet = async (): Promise<WalletState> => {
  const state = await api<WalletState>("/lukas/wallet");
  if (!Array.isArray(state?.eintraege) || typeof state.bereit !== "boolean") throw new Error("Unexpected response");
  return state;
};
export const addToWallet = (entry: object) => api<WalletItem>("/lukas/wallet", { body: entry });
export const changeInWallet = (id: number, entry: object, code: string) => api<WalletItem>(`/lukas/wallet/${id}`, { method: "PUT", body: { code, eintrag: entry } });
export const removeFromWallet = (id: number) => api<void>(`/lukas/wallet/${id}`, { method: "DELETE" });
export const showFromWallet = async (id: number, code: string) => (await api<{ werte: WalletValues }>(`/lukas/wallet/${id}/zeigen`, { body: { code } })).werte;
export const saveWalletCode = (body: { neu: string; alt?: string; schluessel?: string }) => api<void>("/lukas/wallet/code", { method: "PUT", body });

/* The code stays in memory for two minutes, never in storage. A closed tab has forgotten it. */
const OPEN_MS = 120_000;
let kept: { code: string; until: number } | null = null;
export const keepCode = (code: string) => { kept = { code, until: Date.now() + OPEN_MS }; };
export const keptCode = () => kept && kept.until > Date.now() ? kept.code : null;
export const dropCode = () => { kept = null; };

/** German catalogue labels, in the order a person expects them. */
export const WALLET_FIELDS: Record<WalletKind, [field: string, label: string, secret?: boolean][]> = {
  anmeldung: [["BENUTZER", "Benutzername"], ["PASSWORT", "Passwort", true]],
  karte: [["NUMMER", "Kartennummer", true], ["INHABER", "Name auf der Karte"], ["ABLAUF", "Gültig bis"], ["PRUEFZIFFER", "Prüfziffer", true]],
  adresse: [["VORNAME", "Vorname"], ["NACHNAME", "Nachname"], ["FIRMA", "Firma"], ["STRASSE", "Straße und Hausnummer"], ["PLZ", "Postleitzahl"], ["ORT", "Stadt"], ["LAND", "Land"], ["TELEFON", "Telefon"], ["EMAIL", "E-Mail"]],
};

const PLACEHOLDER_LABELS: Record<string, string> = Object.fromEntries((Object.keys(WALLET_FIELDS) as WalletKind[]).flatMap(kind =>
  WALLET_FIELDS[kind].map(([field, label]) => [`${kind === "karte" ? "KARTE_" : kind === "adresse" ? "ADRESSE_" : ""}${field}`, label])));
Object.assign(PLACEHOLDER_LABELS, { ADRESSE_NAME: "Name", KARTE_MONAT: "Gültig bis (Monat)", KARTE_JAHR: "Gültig bis (Jahr)", KARTE_JAHR4: "Gültig bis (Jahr)" });
/** Splits a planned text into words and the wallet values that go in between. */
export const withPlaceholders = (text: string): (string | { feld: string; label: string })[] => text.split(/(\{\{[A-Z][A-Z0-9_]*\}\})/).filter(Boolean).map(part => {
  const name = /^\{\{([A-Z][A-Z0-9_]*)\}\}$/.exec(part)?.[1];
  return name ? { feld: name, label: Object.hasOwn(PLACEHOLDER_LABELS, name) ? PLACEHOLDER_LABELS[name] : name } : part;
});

export const groupDigits = (number: string) => {
  const digits = number.replace(/\D/g, "").slice(0, 19);
  return /^3[47]/.test(digits) ? digits.replace(/^(\d{4})(\d{0,6})(\d{0,5}).*$/, (_, a, b, c) => [a, b, c].filter(Boolean).join(" ")) : digits.replace(/(\d{4})(?=\d)/g, "$1 ");
};
/** Typing 0328 becomes 03/28. Deleting the slash must stay possible. */
export const expiryInput = (value: string, before = "") => {
  const digits = value.replace(/\D/g, "").slice(0, 4);
  return digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits.length === 2 && value.length > before.length ? `${digits}/` : digits;
};
export function cardParts(anzeige: string, now = new Date()): { number: string; expiry: string; expired: boolean } {
  const [number, expiry = ""] = anzeige.split(" · "), [month, year] = expiry.split("/").map(Number);
  return { number, expiry, expired: Boolean(month && year) && new Date(2000 + year, month, 1) <= now };
}
/** The same entry always gets the same colour. No logo is fetched, so no website learns who has an account there. */
export const entryTone = (name: string) => [...name].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) % 6, 7);
export const matches = (item: WalletItem, search: string) => {
  const wanted = search.trim().toLowerCase();
  return !wanted || [item.titel, item.domain, item.anzeige].some(text => text?.toLowerCase().includes(wanted));
};
export const belongsTo = (item: WalletItem, site: string) => Boolean(item.domain && (site === item.domain || site.endsWith(`.${item.domain}`)));

export function newAccountFromSteps(steps: ToolStep[], conversationId: number | null): NewAccount | null {
  for (const step of [...steps].reverse()) {
    if (!step.ok || step.tool !== "wallet") continue;
    try {
      const r = JSON.parse(step.result);
      if (r.surface === "lukas-wallet" && r.conversationId === conversationId && [r.id, r.titel, r.domain, r.benutzer, r.sitzung].every(v => typeof v === "string" && v.length <= 300)
        && (r.vorhanden === undefined || (Array.isArray(r.vorhanden) && r.vorhanden.every((v: unknown) => typeof v === "string")))) return r;
    } catch { /* Ordinary tool output is never treated as a request. */ }
  }
  return null;
}
