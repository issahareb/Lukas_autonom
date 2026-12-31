#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Asks App Store Connect about the builds of this app. Only reads, and prints numbers and states, never the key.
 *
 *   node apps/ios/scripts/builds.mjs free 5   exit 1 unless 5 is higher than every uploaded build
 *   node apps/ios/scripts/builds.mjs wait 5   until Apple has processed build 5, at most 25 minutes
 *
 * Needs ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_P8.
 */
import { sign } from "node:crypto";
import { pathToFileURL } from "node:url";

const bundle = "digital.hareb.lukas";
const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** Apple accepts a token for at most 20 minutes, so every question gets a new one. */
export function token({ ASC_KEY_ID: kid, ASC_ISSUER_ID: iss, ASC_KEY_P8: key }, now = Date.now()) {
  const iat = Math.floor(now / 1000), text = `${part({ alg: "ES256", kid, typ: "JWT" })}.${part({ iss, iat, exp: iat + 600, aud: "appstoreconnect-v1" })}`;
  return `${text}.${sign("sha256", Buffer.from(text), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}

/** Every uploaded build of the app: { number, state }. */
export async function builds(env, read = fetch) {
  const get = async (path) => {
    const response = await read(`https://api.appstoreconnect.apple.com${path}`, { redirect: "error", headers: { authorization: `Bearer ${token(env)}` }, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`App Store Connect answered ${response.status}`);
    return response.json();
  };
  const app = (await get(`/v1/apps?filter[bundleId]=${bundle}&fields[apps]=bundleId`)).data.find((one) => one.attributes.bundleId === bundle);
  if (!app) throw new Error("The key does not see the app");
  const found = [];
  for (let path = `/v1/builds?filter[app]=${app.id}&fields[builds]=version,processingState&limit=200`; path;) {
    const page = await get(path);
    for (const { attributes } of page.data) found.push({ number: attributes.version, state: attributes.processingState });
    const next = page.links?.next && new URL(page.links.next);
    path = next ? next.pathname + next.search : "";
  }
  return found;
}

export const isFree = (number, found) => /^[1-9]\d{0,8}$/.test(number) && found.every((one) => Number(number) > Number(one.number));

export async function wait(number, ask, { tries = 50, pause = () => new Promise((next) => setTimeout(next, 30_000)) } = {}) {
  for (let left = tries; left > 0; left--) {
    const state = (await ask()).find((one) => one.number === number)?.state;
    if (state === "VALID") return state;
    if (state === "INVALID" || state === "FAILED") throw new Error(`Apple refused build ${number}: ${state}`);
    if (left > 1) await pause();
  }
  throw new Error(`Build ${number} is still being processed. It is uploaded, so do not upload it again.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , order, number = ""] = process.argv;
  for (const name of ["ASC_KEY_ID", "ASC_ISSUER_ID", "ASC_KEY_P8"]) if (!process.env[name]) throw new Error(`${name} is missing`);
  if (order === "free") {
    const found = await builds(process.env);
    console.log(`Uploaded so far: ${found.map((one) => one.number).join(", ") || "none"}`);
    if (!isFree(number, found)) throw new Error(`Build ${number} is not free. Nothing was uploaded.`);
    console.log(`Build ${number} is free.`);
  } else if (order === "wait") console.log(`Build ${number}: ${await wait(number, () => builds(process.env))}`);
  else throw new Error("builds.mjs <free|wait> <number>");
}
