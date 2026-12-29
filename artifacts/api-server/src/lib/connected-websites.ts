// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from "node:crypto";
import { pool } from "@workspace/db";
import { externalWebsites, ownWebsites } from "./websites";

/*
 * Websites connected in the dashboard. Their pages load /lukas-visits.js and send their numbers
 * straight to Lukas. The key in the page code is public: it names the website and nothing else, and
 * it only counts together with the address the browser reports. Websites with a server of their own
 * keep using a write token (LUKAS_WEBSITES), which nobody can read in a page.
 */
export type ConnectedWebsite = { id: number; domain: string; key: string; createdAt: Date };
export const MAX_WEBSITES = 20;
const COLUMNS = `id, domain, key, created_at AS "createdAt"`;

/** "https://www.Beispiel.de/preise" becomes "beispiel.de". Null when it is no website address. */
export function websiteDomain(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim() || value.length > 300) return null;
  let url: URL;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value.trim()) ? value.trim() : "https://" + value.trim()); } catch { return null; }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
  const domain = url.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  // The last part starts with a letter, so an IP address is not a website here.
  return domain.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/.test(domain) ? domain : null;
}

/** The address the browser reports belongs to this website or one of its subdomains. */
export function originBelongs(origin: string | undefined, domain: string): boolean {
  let host: string;
  try { host = new URL(origin ?? "").hostname.toLowerCase(); } catch { return false; }
  return host === domain || host.endsWith("." + domain);
}

export async function connectedWebsites(): Promise<ConnectedWebsite[]> {
  const configured = new Set([...ownWebsites(), ...externalWebsites()].map(site => site.domain));
  const { rows } = await pool.query<ConnectedWebsite>(`SELECT ${COLUMNS} FROM lukas_websites ORDER BY id`);
  return rows.filter(site => !configured.has(site.domain));
}

/** Every website whose events arrive here, those from the host's settings first. */
export async function sendsEventsHere(domain: string): Promise<boolean> {
  return ownWebsites().some(site => site.domain === domain) || (await connectedWebsites()).some(site => site.domain === domain);
}

export async function websiteByKey(key: unknown): Promise<ConnectedWebsite | null> {
  if (typeof key !== "string" || !/^[A-Za-z0-9_-]{24}$/.test(key)) return null;
  const { rows } = await pool.query<ConnectedWebsite>(`SELECT ${COLUMNS} FROM lukas_websites WHERE key=$1`, [key]);
  return rows[0] ?? null;
}

export async function connectWebsite(domain: string): Promise<ConnectedWebsite | "known" | "full"> {
  if ([...ownWebsites(), ...externalWebsites()].some(site => site.domain === domain)) return "known";
  const { rows } = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM lukas_websites");
  if (rows[0].n >= MAX_WEBSITES) return "full";
  const added = await pool.query<ConnectedWebsite>(
    `INSERT INTO lukas_websites (domain, key) VALUES ($1, $2) ON CONFLICT (domain) DO NOTHING RETURNING ${COLUMNS}`,
    [domain, randomBytes(18).toString("base64url")]);
  return added.rows[0] ?? "known";
}

/** Removes the connection together with its numbers. */
export async function disconnectWebsite(id: number): Promise<boolean> {
  const { rowCount } = await pool.query(
    `WITH gone AS (DELETE FROM lukas_websites WHERE id=$1 RETURNING domain),
          numbers AS (DELETE FROM lukas_website_events WHERE site IN (SELECT domain FROM gone))
     SELECT 1 FROM gone`, [id]);
  return rowCount === 1;
}

/** When the last event of each website arrived. */
export async function lastEvents(domains: string[]): Promise<Map<string, Date>> {
  if (!domains.length) return new Map();
  const { rows } = await pool.query<{ site: string; at: Date | null }>(
    `SELECT site, (SELECT max(received_at) FROM lukas_website_events e WHERE e.site = d.site) AS at FROM unnest($1::text[]) AS d(site)`, [domains]);
  return new Map(rows.flatMap(row => row.at ? [[row.site, row.at] as const] : []));
}
