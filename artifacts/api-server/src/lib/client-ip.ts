// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Request } from "express";
import { isIP } from "node:net";

/*
 * Who REALLY ASKS? So far, the FIRST entry from X-Forwarded-For was valid. The sender himself
 * writes: `curl -H "X-Forwarded-For: 1.2.3.$RANDOM"" was a new visitor for the rate limit each time
 * - the model costs of the public chat were open upwards. What is reliable is only what the
 * infrastructure itself sets: - Railways Edge sets X-Real-IP on the address that has connected to
 * IHR (docs.railway.com, Public Networking / Specs). - If Cloudflare stands in front of it (e.g.
 * lukas.example.de), this is a Cloudflare address. Only THEN counts CF-Connecting-IP – and only
 * then, because a direct call to the railway domain could invent this head itself.
 */

// Published Cloudflare areas (cloudflare.com/ips), as of 2026.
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

export function isCloudflare(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return CLOUDFLARE_V4.some((c) => inV4(ip, c));
  if (kind === 6) return CLOUDFLARE_V6.some((c) => inV6(ip.toLowerCase(), c));
  return false;
}

function header(req: Request, name: string): string {
  const v = req.headers[name];
  return (Array.isArray(v) ? v[0] : v ?? "").trim();
}

/** The address that counts for rate limits, never from freely writable pens alone. */
export function clientIp(req: Request): string {
  const edge = header(req, "x-real-ip") || req.socket?.remoteAddress?.replace(/^::ffff:/, "") || "";
  if (edge && isCloudflare(edge)) {
    const cf = header(req, "cf-connecting-ip");
    if (isIP(cf)) return cf;
  }
  return isIP(edge) ? edge : "unbekannt";
}

/*
 * Limited date instead of `clear(). Before that, the table was completely emptied at 10,000 intakes
 * — if you flicked enough different addresses, you reset the limits of ALL visitors. Now, only
 * expired intakes are dropped. If the table is still full, all NEW addresses share a common overflow
 * pot with the same limit: existing borders remain, and a flood costs a pot full of requests.
 */
export function createRateLimiter(maxEntries = 10_000) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return function rateLimit(req: Request, limit: number, windowMs: number, area = "standard"): boolean {
    let key = `${area}:${clientIp(req)}`;
    const now = Date.now();
    let bucket = buckets.get(key);
    if (bucket && bucket.resetAt < now) { buckets.delete(key); bucket = undefined; }
    if (!bucket && buckets.size >= maxEntries) {
      for (const [k, v] of buckets) if (v.resetAt < now) buckets.delete(k);
      if (buckets.size >= maxEntries) {
        key = `${area}:__ueberlauf__`;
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

// Preserve the existing module API for consumers.
export { isCloudflare as istCloudflare };
export { createRateLimiter as erstelleRateLimiter };
