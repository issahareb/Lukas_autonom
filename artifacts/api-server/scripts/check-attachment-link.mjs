// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The browser loads pictures and videos itself and cannot send the access code along. The signed
 * address must open exactly one file, for reading, until a fixed time, and nothing else.
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".attachment-link-check-"));
let link, auth;
try {
  await build({
    entryPoints: { link: "src/lib/attachment-link.ts", auth: "src/middlewares/auth.ts" },
    bundle: true, format: "esm", platform: "node", outdir: dir, outExtension: { ".js": ".mjs" }, logLevel: "silent", packages: "external",
  });
  link = await import(`file://${join(dir, "link.mjs")}`);
  auth = await import(`file://${join(dir, "auth.mjs")}`);
} finally { rmSync(dir, { recursive: true, force: true }); }

process.env.LUKAS_API_TOKEN = "first-access-code";
const HOUR = 3_600_000, now = Date.UTC(2026, 11, 29, 12, 34);
const request = (address, method = "GET", extra = {}) => {
  const url = new URL(address, "http://lukas.test");
  return { method, path: url.pathname.replace(/^\/api/, ""), query: { ...Object.fromEntries(url.searchParams), ...extra }, headers: {} };
};
const opens = (address, method, at = now, extra) => link.opensAttachment(request(address, method, extra), at);

const address = link.attachmentLink(7, now);
assert.match(address, /^\/api\/attachments\/file\/7\?until=\d{10}&key=[\w-]{43}$/);
assert.ok(!address.includes("access-code"));
assert.ok(opens(address) && opens(address, "HEAD"), "reading works");
assert.equal(link.attachmentLink(7, now + HOUR), address, "a refreshed list keeps the address, so pictures are not loaded again");

for (const method of ["DELETE", "POST", "PUT", "PATCH"]) assert.equal(opens(address, method), false, method);
assert.equal(opens(address.replace("/7?", "/8?")), false, "another file");
assert.equal(opens(address.replace("/file/7", "/7")), false, "the list of a conversation");
assert.equal(opens(address.replace("/file/7", "/file/7/more")), false, "a longer path");
assert.equal(opens("/api/attachments/file/7"), false, "no signature");
assert.equal(opens(address.replace(/key=.*/, "key=")), false, "an empty signature");
assert.equal(opens(address, "GET", now, { key: ["a", "b"] }), false, "a repeated parameter");
const until = Number(/until=(\d+)/.exec(address)[1]);
assert.equal(opens(address.replace(String(until), String(until + 3600))), false, "a longer time than signed");
assert.ok(until * 1000 - now >= 6 * HOUR && until * 1000 - now <= 12 * HOUR, "valid for 6 to 12 hours");
assert.equal(opens(address, "GET", until * 1000 - 1000), true);
assert.equal(opens(address, "GET", until * 1000), false, "expired");

process.env.LUKAS_API_TOKEN = "second-access-code";
assert.equal(opens(address), false, "a new access code ends old addresses");
delete process.env.LUKAS_API_TOKEN;
assert.equal(opens(address), false, "nothing opens without an access code");
assert.equal(link.attachmentLink(7, now), "/api/attachments/file/7");

// The whole way through the access check of the private API.
process.env.LUKAS_API_TOKEN = "first-access-code";
const passes = (address, method) => {
  let through = false, status = 200;
  const response = { status(code) { status = code; return this; }, json() { return this; } };
  auth.lukasAuth(request(address, method), response, () => { through = true; });
  assert.ok(through || status === 401, String(status));
  return through;
};
const fresh = link.attachmentLink(7);
assert.equal(passes(fresh), true);
assert.equal(passes(fresh, "DELETE"), false);
assert.equal(passes("/api/attachments/file/7"), false);
assert.equal(passes("/api/lukas/memories?" + fresh.split("?")[1]), false);
console.log("OK: signed file addresses open one file for reading, for a limited time.");
