// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { test } from "node:test";
import { builds, isFree, token, wait } from "./builds.mjs";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const env = { ASC_KEY_ID: "KEY", ASC_ISSUER_ID: "ISSUER", ASC_KEY_P8: privateKey.export({ type: "pkcs8", format: "pem" }) };
const build = (version, processingState = "VALID") => ({ attributes: { version, processingState } });

test("the token is signed the way Apple reads it", () => {
  const [head, body, signature] = token(env, 1_000_000).split(".");
  assert.deepEqual(JSON.parse(Buffer.from(head, "base64url")), { alg: "ES256", kid: "KEY", typ: "JWT" });
  assert.deepEqual(JSON.parse(Buffer.from(body, "base64url")), { iss: "ISSUER", iat: 1000, exp: 1600, aud: "appstoreconnect-v1" });
  assert.equal(verify("sha256", Buffer.from(`${head}.${body}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")), true);
});

test("all pages of the one app are read, and only from Apple", async () => {
  const asked = [], answer = (value) => ({ ok: true, json: async () => value });
  const read = async (address) => {
    asked.push(new URL(address));
    if (address.includes("/v1/apps")) return answer({ data: [{ id: "8", attributes: { bundleId: "digital.hareb.lukas.other" } }, { id: "7", attributes: { bundleId: "digital.hareb.lukas" } }] });
    return answer(address.includes("cursor") ? { data: [build("4")] } : { data: [build("3")], links: { next: "https://elsewhere.example/v1/builds?cursor=2" } });
  };
  assert.deepEqual(await builds(env, read), [{ number: "3", state: "VALID" }, { number: "4", state: "VALID" }]);
  assert.equal(asked[1].searchParams.get("filter[app]"), "7");
  assert.ok(asked.every((one) => one.host === "api.appstoreconnect.apple.com"));
  await assert.rejects(builds(env, async () => ({ ok: false, status: 401 })), /401/);
  await assert.rejects(builds(env, async () => answer({ data: [] })), /does not see/);
});

test("only a higher number is free", () => {
  const found = [{ number: "4" }, { number: "10" }];
  assert.equal(isFree("11", found), true);
  for (const number of ["4", "9", "10", "", "0", "011", "11.5", "x"]) assert.equal(isFree(number, found), false, number);
  assert.equal(isFree("1", []), true);
});

test("waiting ends with Apple's word", async () => {
  const states = [[], [{ number: "5", state: "PROCESSING" }], [{ number: "5", state: "VALID" }]];
  let pauses = 0;
  const pause = async () => { pauses++; };
  assert.equal(await wait("5", async () => states.shift(), { pause }), "VALID");
  assert.equal(pauses, 2);
  await assert.rejects(wait("5", async () => [{ number: "5", state: "INVALID" }], { pause }), /refused/);
  await assert.rejects(wait("5", async () => [], { tries: 2, pause }), /do not upload it again/);
});
