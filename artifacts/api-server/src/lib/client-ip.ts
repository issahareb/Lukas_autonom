// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Request } from "express";
import { isIP } from "node:net";

/*
 * WER FRAGT WIRKLICH AN?
 *
 * Bisher galt der ERSTE Eintrag aus X-Forwarded-For. Den schreibt aber der
 * Absender selbst: `curl -H "X-Forwarded-For: 1.2.3.$RANDOM"` war fuer das
 * Rate-Limit jedes Mal ein neuer Besucher — die Modellkosten des oeffentlichen
 * Chats waren damit nach oben offen.
 *
 * Verlaesslich ist nur, was die Infrastruktur selbst setzt:
 *   - Railways Edge setzt X-Real-IP auf die Adresse, die sich mit IHR
 *     verbunden hat (docs.railway.com, Public Networking / Specs).
 *   - Steht Cloudflare davor (z. B. lukas.beispiel.de), ist das eine
 *     Cloudflare-Adresse. Nur DANN zaehlt CF-Connecting-IP — und nur dann,
 *     weil ein direkter Aufruf der Railway-Domain diesen Kopf selbst
 *     erfinden koennte.
 */

// Veroeffentlichte Cloudflare-Bereiche (cloudflare.com/ips), Stand 2026.
const CLOUDFLARE_V4 = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22",
  "141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20",
  "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
  "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
];
const CLOUDFLARE_V6 = [
  "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32",
  "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
];

function v4ToInt(ip: string): number {
  return ip.split(".").reduce((n, part) => (n << 8) + Number(part), 0) >>> 0;
}

function inV4(ip: string, cidr: string): boolean {
  const [base, bits] = cidr.split("/");
  const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0;
  return (v4ToInt(ip) & mask) === (v4ToInt(base) & mask);
}

function v6ToBigInt(ip: string): bigint {
  const [head, tail = ""] = ip.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const parts = ip.includes("::") ? [...h, ...Array(8 - h.length - t.length).fill("0"), ...t] : h;
  return parts.reduce((n, p) => (n << 16n) + BigInt(parseInt(p || "0", 16)), 0n);
}

function inV6(ip: string, cidr: string): boolean {
  const [base, bits] = cidr.split("/");
  const shift = BigInt(128 - Number(bits));
  return v6ToBigInt(ip) >> shift === v6ToBigInt(base) >> shift;
}

export function istCloudflare(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return CLOUDFLARE_V4.some((c) => inV4(ip, c));
  if (kind === 6) return CLOUDFLARE_V6.some((c) => inV6(ip.toLowerCase(), c));
  return false;
}

function kopf(req: Request, name: string): string {
  const v = req.headers[name];
  return (Array.isArray(v) ? v[0] : v ?? "").trim();
}

/** Die Adresse, die fuer Rate-Limits zaehlt. Nie aus frei beschreibbaren Koepfen allein. */
export function clientIp(req: Request): string {
  const edge = kopf(req, "x-real-ip") || req.socket?.remoteAddress?.replace(/^::ffff:/, "") || "";
  if (edge && istCloudflare(edge)) {
    const cf = kopf(req, "cf-connecting-ip");
    if (isIP(cf)) return cf;
  }
  return isIP(edge) ? edge : "unbekannt";
}

/*
 * Begrenztes Gedaechtnis statt `clear()`.
 *
 * Vorher wurde die Tabelle bei 10.000 Eintraegen komplett geleert — wer genug
 * verschiedene Adressen vortaeuschte, setzte damit die Grenzen ALLER Besucher
 * zurueck. Jetzt fallen nur abgelaufene Eintraege raus. Ist die Tabelle dann
 * immer noch voll, teilen sich alle NEUEN Adressen einen gemeinsamen
 * Ueberlauf-Topf mit derselben Grenze: bestehende Grenzen bleiben stehen, und
 * eine Flut kostet hoechstens einen Topf voll Anfragen.
 */
export function erstelleRateLimiter(maxEintraege = 10_000) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return function rateLimit(req: Request, limit: number, windowMs: number, bereich = "standard"): boolean {
    let key = `${bereich}:${clientIp(req)}`;
    const now = Date.now();
    let bucket = buckets.get(key);
    if (bucket && bucket.resetAt < now) { buckets.delete(key); bucket = undefined; }
    if (!bucket && buckets.size >= maxEintraege) {
      for (const [k, v] of buckets) if (v.resetAt < now) buckets.delete(k);
      if (buckets.size >= maxEintraege) {
        key = `${bereich}:__ueberlauf__`;
        bucket = buckets.get(key);
      }
    }
    if (!bucket) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    bucket.count++;
    return bucket.count <= limit;
  };
}
