// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { createHmac } from "node:crypto";
import { sameToken } from "../middlewares/safeguards";

/*
 * The browser loads pictures, videos and downloads itself, and such a request cannot carry the
 * Authorization header. The private file list therefore hands out addresses that open exactly one
 * file for reading until a fixed time. The signature is derived from the access code: a new code
 * ends every old address, and without a code nothing is signed and nothing opens.
 *
 * The address stays the same for a whole window, so a refreshed list does not load every picture
 * again.
 */
const WINDOW_SECONDS = 6 * 60 * 60;
const FILE = /^\/attachments\/file\/([1-9]\d{0,9})$/;

const accessCode = () => process.env.LUKAS_API_TOKEN?.trim();
const sign = (id: number, until: number, code: string) =>
  createHmac("sha256", code).update(`lukas attachment link 1\n${id}\n${until}`).digest("base64url");

/** Address of one file for `<img>`, `<video>` and downloads. Valid for 6 to 12 hours. */
export function attachmentLink(id: number, now = Date.now()): string {
  const path = `/api/attachments/file/${id}`;
  const code = accessCode();
  if (!code) return path;
  const until = (Math.floor(now / 1000 / WINDOW_SECONDS) + 2) * WINDOW_SECONDS;
  return `${path}?until=${until}&key=${sign(id, until, code)}`;
}

/** Whether this request may read this one file without the access code in a header. */
export function opensAttachment(request: { method: string; path: string; query: Record<string, unknown> }, now = Date.now()): boolean {
  const id = Number(FILE.exec(request.path)?.[1]);
  const code = accessCode();
  if (!id || !code || (request.method !== "GET" && request.method !== "HEAD")) return false;
  const { until, key } = request.query;
  if (typeof until !== "string" || typeof key !== "string" || !/^\d{10}$/.test(until)) return false;
  const seconds = Number(until);
  // A longer validity than the list hands out can only be made up.
  if (seconds * 1000 <= now || seconds * 1000 > now + 2 * WINDOW_SECONDS * 1000) return false;
  return sameToken(key, sign(id, seconds, code));
}
