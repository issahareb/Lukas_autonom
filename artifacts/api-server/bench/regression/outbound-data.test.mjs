// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import {classifyOutboundData as classify} from "../../../../lib/lukas-core/src/agent/outbound-data.mjs";

test("credentials in fields, URLs, nested arguments and keys", () => {
  const credential = "Bearer " + "fixture".repeat(4);
  for (const item of [
    {clientSecret:"test-only"}, {access_token:"test-only"}, {headers:{Authorization:credential}},
    {params:[{[credential]:"x"}]}, "-----BEGIN PRIVATE KEY-----", "https://example.invalid/?q="+encodeURIComponent(credential),
    {api_key:"test-only"}, "ghp_"+"x".repeat(36), ["sk-"+"y".repeat(36)],
    "https://example.invalid/?q=Bearer+"+"fixture".repeat(4)+"%zz",
  ]) assert.equal(classify(item),"restricted");
});

test("card checksums and bank accounts embedded in prose", () => {
  for (const item of ["4111111111111111", "Card 4111-1111-1111-1111", {cardNumber:"378282246310005"}])
    assert.equal(classify(item),"restricted");
  for (const item of ["IBAN DE89 3704 0044 0532 0130 00", "DE89370400440532013000 for payment",
    "Invoice (GB82 WEST 1234 5698 7654 32).", {body:"Please pay DE89370400440532013000 thanks"}])
    assert.equal(classify(item),"financial");
});

test("ordinary work avoids unnecessary approval and false denials", () => {
  for (const item of ["4111111111111112", "Invoice 2026122700048123", "How do I reset my password?",
    "2026-12-27", "Please call +49 151 23456789", "Discuss API key rotation", "DE00370400440532013000",
    {customerId:"1234567890123456", password:"[redacted]"}, {orderId:"ref-17391", amountMinor:600, currency:"EUR"}])
    assert.equal(classify(item),"ordinary");
});

test("uninspectable payloads fail closed", () => {
  const cycle = {};
  cycle.more = cycle;
  for (const item of [cycle, Array(17000).fill("a"), "x".repeat(1048577)])
    assert.equal(classify(item),"uninspectable");
});
