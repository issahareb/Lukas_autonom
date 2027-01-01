// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { sensitiveProfile, profileBlocks } from "./sensitive-profile";
import { randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { db, walletCodeTable as codes, walletTable as wallet, type WalletRow } from "@workspace/db";
import { WALLET_TENANT, walletStamp } from "./wallet-scope";
import { getDomain } from "tldts";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { libWalletMessages as localizedCopy } from "../locales/de";
import { libWalletMessages as english } from "../locales/en";
import { normalizeSession } from "./credentials";
import { logger } from "./logger";
import { decrypt, encrypt, vaultReady } from "./vault";

/*
 * Sign-ins, cards and addresses. Lukas sees names and may use an entry by its placeholder; the value
 * goes from here to the browser service and is typed there, only on the website it belongs to. A
 * card needs an approval that names shop and amount. The operator reads values with the wallet code.
 */
export type WalletKind = "anmeldung" | "karte" | "adresse";
export type WalletItem = {
  id: number; art: WalletKind; titel: string; domain: string | null; sitzung: string | null; anzeige: string;
  quelle: "betreiber" | "lukas"; zuletztBenutzt: string | null; updatedAt: string;
};
/** Something the operator can fix. The text is safe to show and never contains a value. */
export class WalletError extends Error { constructor(message: string, readonly status = 400) { super(message); } }

const short = z.string().trim().max(200);
const secret = z.string().min(1).max(500);
const tenantRows = () => eq(wallet.tenantId, WALLET_TENANT);
const ownRow = (id: number) => and(tenantRows(), eq(wallet.id, id));
const ownCode = () => eq(codes.tenantId, WALLET_TENANT);

export function websiteOf(raw: string): string | null {
  const name = String(raw ?? "").trim().toLowerCase();
  if (!name || /[\\@\s]/.test(name)) return null;
  try {
    const url = new URL(name.includes("://") ? name : "https://" + name);
    if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
    const host = url.hostname.replace(/\.$/, "");
    if (!/^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(host)) return null;
    // Leave the full host intact, including www. Reject shared hosting roots.
    return getDomain(host, { allowPrivateDomains: true }) ? host : null;
  } catch { return null; }
}
const domain = z.string().max(300).transform((value, ctx) => websiteOf(value) ?? (ctx.addIssue({ code: "custom", message: "domain" }), z.NEVER));
const cardNumber = z.string().max(40).transform(value => value.replace(/[\s-]/g, "")).refine(value => /^\d{12,19}$/.test(value) && luhn(value));
const expiry = z.string().trim().transform((value, ctx) => {
  const found = /^(0?[1-9]|1[0-2])\s*[/.-]\s*(?:20)?(\d{2})$/.exec(value);
  return found ? `${found[1].padStart(2, "0")}/${found[2]}` : (ctx.addIssue({ code: "custom", message: "ablauf" }), z.NEVER);
});
const account = z.strictObject({ art: z.literal("anmeldung"), titel: short.optional(), domain, benutzer: short.min(1), passwort: secret.optional(), erzeugen: z.boolean().optional(), sitzung: short.optional(), vonLukas: z.boolean().optional() });
const card = z.strictObject({ art: z.literal("karte"), titel: short.optional(), inhaber: short.min(1), nummer: cardNumber.optional(), ablauf: expiry, pruefziffer: z.literal("").optional() });
const address = z.strictObject({ art: z.literal("adresse"), titel: short.optional(), vorname: short.min(1), nachname: short.min(1), firma: short.optional(), strasse: short.min(1), plz: short.min(1), ort: short.min(1), land: short.min(1), telefon: short.optional(), email: short.optional() });
export const walletInput = z.discriminatedUnion("art", [account, card, address]);

function luhn(number: string): boolean {
  let sum = 0;
  for (const [i, digit] of [...number].reverse().entries()) { const n = Number(digit) * (i % 2 ? 2 : 1); sum += n > 9 ? n - 9 : n; }
  return sum % 10 === 0;
}
const brand = (number: string) => /^4/.test(number) ? "Visa" : /^(5[1-5]|2[2-7])/.test(number) ? "Mastercard" : /^3[47]/.test(number) ? "American Express" : /^(6011|65|64[4-9])/.test(number) ? "Discover" : "";

/** Twenty characters, at least one of each kind, none that are easily mistaken for another. */
export function strongPassword(): string {
  const kinds = ["abcdefghijkmnpqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789", "-_!*"];
  const pick = (from: string) => from[randomInt(from.length)];
  const letters = [...kinds.map(pick), ...Array.from({ length: 16 }, () => pick(kinds.slice(0, 3).join("")))];
  for (let i = letters.length - 1; i > 0; i--) { const j = randomInt(i + 1); [letters[i], letters[j]] = [letters[j], letters[i]]; }
  return letters.join("");
}

type Values = Record<string, string>;
const open = (row: WalletRow): Values => {
  const values = JSON.parse(decrypt(row.geheim)) as Values;
  // Older encrypted records may have a CVC. Never return or re-save it.
  delete values.PRUEFZIFFER;
  return values;
};
/** Column by column. The encrypted value must not slip into a list through a spread. */
const shown = (row: WalletRow): WalletItem => ({
  id: row.id, art: row.art, titel: row.titel, domain: row.domain, sitzung: row.sitzung, anzeige: row.anzeige,
  quelle: row.quelle, zuletztBenutzt: row.zuletztBenutzt?.toISOString() ?? null, updatedAt: row.updatedAt.toISOString(),
});

export async function listWallet(): Promise<WalletItem[]> {
  return (await db.select().from(wallet).where(tenantRows()).orderBy(asc(wallet.titel), asc(wallet.id))).map(shown);
}
async function rowOf(id: number): Promise<WalletRow> {
  const [row] = await db.select().from(wallet).where(ownRow(id)).limit(1);
  if (!row) throw new WalletError(localizedCopy.notFound, 404);
  return row;
}

/** Create or change an entry. A field left empty while changing keeps its stored value. */
export async function saveWallet(raw: unknown, id?: number): Promise<WalletItem> {
  if (!vaultReady()) throw new WalletError(localizedCopy.noKey, 503);
  const parsed = walletInput.safeParse(raw);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? "");
    throw new WalletError(field === "domain" ? localizedCopy.invalidDomain : field === "nummer" ? localizedCopy.invalidCard : field === "ablauf" ? localizedCopy.invalidExpiry : localizedCopy.invalid);
  }
  const input = parsed.data, before = id === undefined ? null : await rowOf(id), old = before ? open(before) : {};
  if (before && before.art !== input.art) throw new WalletError(localizedCopy.invalid);
  let values: Values, titel: string, anzeige: string, site: string | null = null, sitzung: string | null = null;
  if (input.art === "anmeldung") {
    const passwort = input.passwort ?? (input.erzeugen ? strongPassword() : old.PASSWORT);
    if (!passwort) throw new WalletError(localizedCopy.passwordMissing);
    values = { BENUTZER: input.benutzer, PASSWORT: passwort };
    site = input.domain; anzeige = input.benutzer; titel = input.titel || site;
    sitzung = before?.sitzung ?? (normalizeSession(input.sitzung || site.replace(/\./g, "-")) || null);
    if (!before && !input.sitzung) for (let n = 2; (await db.select({ id: wallet.id }).from(wallet).where(and(tenantRows(), eq(wallet.sitzung, sitzung!))).limit(1)).length; n++) sitzung = `${normalizeSession(site.replace(/\./g, "-")).slice(0, 55)}-${n}`;
  } else if (input.art === "karte") {
    const nummer = input.nummer ?? old.NUMMER;
    if (!nummer) throw new WalletError(localizedCopy.invalidCard);
    const [monat, jahr] = input.ablauf.split("/");
    values = { INHABER: input.inhaber, NUMMER: nummer, ABLAUF: input.ablauf, MONAT: monat, JAHR: jahr, JAHR4: `20${jahr}` };
    titel = input.titel || brand(nummer) || localizedCopy.card; anzeige = `•••• ${nummer.slice(-4)} · ${input.ablauf}`;
  } else {
    const all: Array<[string, string | undefined]> = [["VORNAME", input.vorname], ["NACHNAME", input.nachname], ["NAME", `${input.vorname} ${input.nachname}`], ["FIRMA", input.firma], ["STRASSE", input.strasse], ["PLZ", input.plz], ["ORT", input.ort], ["LAND", input.land], ["TELEFON", input.telefon], ["EMAIL", input.email]];
    values = {};
    for (const [name, value] of all) if (value) values[name] = value;
    titel = input.titel || `${input.vorname} ${input.nachname}`; anzeige = `${input.plz} ${input.ort}`;
  }
  const row = { tenantId: WALLET_TENANT, revision: randomUUID(), art: input.art, titel, domain: site, sitzung, anzeige, geheim: encrypt(JSON.stringify(values)), updatedAt: new Date() };
  const [saved] = before
    ? await db.update(wallet).set(row).where(and(ownRow(before.id), eq(wallet.revision, before.revision))).returning()
    : await db.insert(wallet).values({ ...row, quelle: input.art === "anmeldung" && input.vonLukas ? "lukas" : "betreiber" }).onConflictDoNothing().returning();
  if (!saved) throw new WalletError(localizedCopy.exists, 409);
  logger.info({ id: saved.id, art: saved.art, neu: !before }, "Wallet entry saved");
  return shown(saved);
}
export async function deleteWallet(id: number): Promise<void> {
  await rowOf(id);
  await db.delete(wallet).where(ownRow(id));
  logger.info({ id }, "Wallet entry deleted");
}

// ── The code that opens values in the dashboard ─────────────────────────────

const derive = promisify(scrypt) as (value: string, salt: Buffer, length: number) => Promise<Buffer>;
const ATTEMPTS = 5, LOCK_MINUTES = 15;
export async function walletCodeSet(): Promise<boolean> {
  return (await db.select({ id: codes.id }).from(codes).where(ownCode()).limit(1)).length > 0;
}
/** The attempt counts before the comparison, so parallel guesses cannot slip past the limit. */
async function checkCode(given: unknown): Promise<void> {
  const counted = sql`(CASE WHEN ${codes.gesperrtBis} IS NULL THEN ${codes.fehlversuche} ELSE 0 END) + 1`;
  const [row] = await db.update(codes)
    .set({ fehlversuche: counted, gesperrtBis: sql`CASE WHEN ${counted} >= ${ATTEMPTS} THEN now() + make_interval(mins => ${LOCK_MINUTES}) END` })
    .where(sql`${codes.tenantId} = ${WALLET_TENANT} AND ${codes.id} = 1 AND (${codes.gesperrtBis} IS NULL OR ${codes.gesperrtBis} < now())`).returning();
  if (!row) throw new WalletError(await walletCodeSet() ? localizedCopy.codeLocked : localizedCopy.codeMissing, await walletCodeSet() ? 429 : 409);
  const [salt, hash] = row.hash.split(":").map(part => Buffer.from(part, "base64url"));
  if (!timingSafeEqual(await derive(String(given ?? "").slice(0, 200), salt, 32), hash)) { logger.warn("Wallet code rejected"); throw new WalletError(localizedCopy.codeWrong, 403); }
  await db.update(codes).set({ fehlversuche: 0, gesperrtBis: null }).where(and(ownCode(), eq(codes.hash, row.hash))).returning({ id: codes.id }).then(rows => { if (!rows.length) throw new WalletError(localizedCopy.codeWrong, 403); });
}
/** Set it once. Later only with the old code, or with the vault key from the server settings. */
export async function setWalletCode(input: { neu: string; alt?: string; schluessel?: string }): Promise<void> {
  if (!vaultReady()) throw new WalletError(localizedCopy.noKey, 503);
  const salt = randomBytes(16), hash = `${salt.toString("base64url")}:${(await derive(input.neu, salt, 32)).toString("base64url")}`;
  if (input.schluessel !== undefined) {
    const [given, real] = await Promise.all([input.schluessel.trim(), process.env.LUKAS_TRESOR_SCHLUESSEL!.trim()].map(value => derive(value, salt, 32)));
    if (!timingSafeEqual(given, real)) throw new WalletError(localizedCopy.keyWrong, 403);
  } else {
    // Two first codes at the same moment: exactly one wins, the other needs the winner's code.
    if ((await db.insert(codes).values({ tenantId: WALLET_TENANT, id: 1, hash }).onConflictDoNothing().returning()).length) { logger.info("Wallet code set"); return; }
    await checkCode(input.alt);
  }
  await db.insert(codes).values({ tenantId: WALLET_TENANT, id: 1, hash }).onConflictDoUpdate({ target: codes.tenantId, set: { hash, fehlversuche: 0, gesperrtBis: null, updatedAt: new Date() } });
  logger.info("Wallet code changed");
}
/** Values of one entry for the operator's eyes. No tool leads here. */
export async function revealWallet(id: number, code: unknown): Promise<Values> {
  await checkCode(code);
  const row = await rowOf(id);
  logger.info({ id }, "Wallet entry shown");
  return open(row);
}
export async function changeWallet(id: number, raw: unknown, code: unknown): Promise<WalletItem> {
  // A new website on an old password would hand it over. So a change needs the code as well.
  await checkCode(code);
  return saveWallet(raw, id);
}

// ── What the browser service receives ───────────────────────────────────────

/** `domain` binds a value to a website, `rahmen` allows a payment provider's frame, `offen` is not redacted, `cent` binds a card to an amount. */
export type WalletValue = { wert: string; domain?: string; rahmen?: true; offen?: true; passwort?: true; cent?: number; waehrung?: string };
const payment = z.strictObject({ karte: z.number().int().positive(), haendler: domain, betrag: z.number().min(0.01).max(1_000_000).refine(n => Math.round(n * 100) / 100 === n), waehrung: z.enum(["EUR", "USD", "GBP", "CHF"]) });
const PLACEHOLDER = /\{\{([A-Z][A-Z0-9_]*)\}\}/g;
export const placeholders = (steps: unknown): string[] => [...new Set([...JSON.stringify(steps ?? "").matchAll(PLACEHOLDER)].map(found => found[1]))];

/** Only the values this plan really uses. Everything else stays in the vault. */
export async function walletForPlan(input: Record<string, unknown>, expected?: string | null): Promise<Record<string, WalletValue>> {
  const names = placeholders(input.schritte), result: Record<string, WalletValue> = {}, used = new Set<number>();
  if (!names.some(n => /^(?:PASSWORT$|BENUTZER$|ADRESSE_|KARTE_)/.test(n))) return result;
  if (sensitiveProfile !== "legacy") throw new WalletError("Wallet transfer disabled", 403);
  const rows = await db.select().from(wallet).where(tenantRows());
  // Resolve only the exact snapshot for which the one-time approval was consumed.
  if (expected !== undefined && expected !== walletStamp(rows)) throw new WalletError(localizedCopy.invalid, 409);
  const put = (row: WalletRow, prefix: string, rules: (name: string) => Omit<WalletValue, "wert">) => {
    let values: Values;
    try { values = open(row); } catch { logger.warn({ id: row.id }, "Wallet entry not readable"); return; }
    for (const [name, wert] of Object.entries(values)) if (names.includes(prefix + name)) { result[prefix + name] = { wert, ...rules(name) }; used.add(row.id); }
  };
  const own = rows.find(row => row.art === "anmeldung" && row.sitzung === normalizeSession(String(input.sitzung ?? "")));
  if (own && (!own.domain || websiteOf(own.domain) !== own.domain)) throw new WalletError(localizedCopy.invalidDomain);
  if (own) put(own, "", name => ({ domain: own.domain!, ...(name === "PASSWORT" ? { passwort: true as const } : { offen: true as const }) }));
  if (names.some(name => name.startsWith("ADRESSE_"))) {
    const all = rows.filter(row => row.art === "adresse"), chosen = input.adresse === undefined && all.length === 1 ? all[0] : all.find(row => row.id === input.adresse);
    if (!chosen) throw new WalletError(all.length ? localizedCopy.whichAddress : localizedCopy.noAddress);
    const steps = Array.isArray(input.schritte) ? input.schritte : [];
    const site = input.zahlung ? payment.safeParse(input.zahlung).data?.haendler :
      steps[0]?.art === "oeffne" && /^https:\/\//i.test(steps[0].url) ? websiteOf(steps[0].url) : null;
    if (!site) throw new WalletError(localizedCopy.invalidDomain);
    put(chosen, "ADRESSE_", () => ({ domain: site }));
  }
  if (names.some(name => name.startsWith("KARTE_"))) {
    const order = payment.safeParse(input.zahlung);
    if (!order.success) throw new WalletError(localizedCopy.paymentMissing);
    const chosen = rows.find(row => row.art === "karte" && row.id === order.data.karte);
    if (!chosen) throw new WalletError(localizedCopy.noCard);
    put(chosen, "KARTE_", () => ({ domain: order.data.haendler, rahmen: true, cent: Math.round(order.data.betrag * 100), waehrung: order.data.waehrung }));
  }
  if (used.size) await db.update(wallet).set({ zuletztBenutzt: new Date() }).where(and(tenantRows(), inArray(wallet.id, [...used]))).catch(() => {});
  return result;
}
/** One value for the field the operator has tapped during a takeover. */
export async function walletForField(id: number, field: string, code: unknown): Promise<WalletValue> {
  if (sensitiveProfile !== "legacy") throw new WalletError("Wallet transfer disabled", 403);
  await checkCode(code);
  const row = await rowOf(id), wert = open(row)[field];
  if (!wert) throw new WalletError(localizedCopy.fieldMissing, 404);
  // A tap alone carries no reviewed merchant, amount or address destination.
  if (row.art !== "anmeldung" || !row.domain || websiteOf(row.domain) !== row.domain) throw new WalletError(localizedCopy.invalidDomain);
  await db.update(wallet).set({ zuletztBenutzt: new Date() }).where(ownRow(id));
  return { wert, domain: row.domain, ...(field === "PASSWORT" ? { passwort: true } : { offen: true }) };
}

// ── The tool ────────────────────────────────────────────────────────────────

const toolInput = z.discriminatedUnion("aktion", [
  z.object({ aktion: z.literal("liste") }),
  z.object({ aktion: z.literal("neues_konto"), dienst: short.min(1), domain, benutzer: short.optional() }),
  z.object({ aktion: z.literal("benutzername"), id: z.number().int().positive(), benutzer: short.min(1) }),
]);
export async function useWallet(raw: unknown, conversationId?: number, byTelephone = false, expected?: string | null): Promise<string> {
  if (sensitiveProfile === "broker" || profileBlocks("wallet")) throw new WalletError(localizedCopy.disabled, 403);
  const parsed = toolInput.safeParse(raw);
  if (!parsed.success) throw new Error(parsed.error.issues.some(issue => issue.path[0] === "domain") ? localizedCopy.invalidDomain : localizedCopy.invalidTool);
  const input = parsed.data;
  if (input.aktion === "benutzername") {
    const row = await rowOf(input.id);
    if (row.art !== "anmeldung") throw new Error(localizedCopy.notFound);
    const versions = await db.select({ id: wallet.id, revision: wallet.revision }).from(wallet).where(tenantRows());
    if (!expected || expected !== walletStamp(versions)) throw new WalletError(localizedCopy.invalid, 409);
    const changed = await db.update(wallet).set({ revision: randomUUID(), anzeige: input.benutzer, geheim: encrypt(JSON.stringify({ ...open(row), BENUTZER: input.benutzer })), updatedAt: new Date() })
      .where(and(ownRow(row.id), eq(wallet.revision, row.revision))).returning({ id: wallet.id });
    if (!changed.length) throw new WalletError(localizedCopy.invalid, 409);
    return localizedCopy.renamed(input.benutzer);
  }
  const items = await listWallet();
  if (input.aktion === "liste") return JSON.stringify({
    anmeldungen: items.filter(item => item.art === "anmeldung").map(({ id, titel, domain, anzeige, sitzung }) => ({ id, titel, domain, benutzer: anzeige, sitzung })),
    karten: items.filter(item => item.art === "karte").map(({ id, titel, anzeige }) => ({ id, titel, karte: anzeige })),
    adressen: items.filter(item => item.art === "adresse").map(({ id, titel, anzeige }) => ({ id, titel, ort: anzeige })),
    hinweis: localizedCopy.listHint,
  });
  if (byTelephone || !Number.isSafeInteger(conversationId) || conversationId! <= 0) throw new Error(localizedCopy.needsDashboard);
  if (!vaultReady()) throw new Error(localizedCopy.noKey);
  const there = items.filter(item => item.art === "anmeldung" && item.domain === input.domain);
  const base = normalizeSession(input.domain.replace(/\./g, "-")).slice(0, 55), taken = new Set(items.map(item => item.sitzung));
  let sitzung = base; for (let n = 2; taken.has(sitzung); n++) sitzung = `${base}-${n}`;
  return JSON.stringify({
    surface: "lukas-wallet", id: randomUUID(), conversationId, titel: input.dienst, domain: input.domain, benutzer: input.benutzer ?? "", sitzung,
    ...(there.length ? { vorhanden: there.map(item => item.anzeige) } : {}), hinweis: localizedCopy.cardHint(sitzung),
  });
}

type ChatMessage = { role: string; content: string; steps?: unknown };
/** "The password is in the wallet" continues the task before it, with the same tools. */
export function walletRoutingText(history: ChatMessage[], content: string): string {
  const done: string[] = [localizedCopy.saved, english.saved];
  if (!done.includes(content)) return content;
  const previous = history.slice(0, -1).reverse();
  const asked = previous.find(m => m.role === "assistant");
  if (!Array.isArray(asked?.steps) || !asked.steps.some(step => step?.tool === "wallet")) return content;
  return previous.find(m => m.role === "user" && !done.includes(m.content))?.content || content;
}
