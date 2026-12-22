// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogRate, priceOf, rateFor, setCatalogRates, upperBound } from "../../../../lib/lukas-core/src/usage/prices.ts";
import { budgetState, chargeFor, estimateTokens } from "../../../../lib/lukas-core/src/usage/work-budget.ts";

const route = (id) => ({ provider: id.split(":")[0], model: id.slice(id.indexOf(":") + 1) });
const tokens = (fresh, output, read = 0, write = 0) => ({ fresh, output, read, write });

test("listed prices, dated model names and cache buckets", () => {
  const { rate, basis } = rateFor(route("openai:gpt-6.1-sol-2026-11-30"));
  assert.equal(basis, "list");
  // USD 2 input, 0.10 cached, 2.50 written and 10 output per million tokens.
  assert.equal(priceOf(tokens(100_000, 10_000, 50_000, 20_000), rate), 200_000 + 100_000 + 5_000 + 50_000);
  assert.equal(rateFor(route("anthropic:claude-haiku-4-5-20251001")).basis, "list");
  assert.equal(priceOf(tokens(null, 1), rate), null, "Unknown usage has no price");
});
test("long requests use the higher rate for the whole request", () => {
  const { rate } = rateFor(route("openai:gpt-6-sol"));
  assert.equal(priceOf(tokens(272_000, 0), rate), 544_000);
  assert.equal(priceOf(tokens(272_001, 0), rate), 1_088_004);
  assert.equal(priceOf(tokens(200_000, 1_000, 72_001), rate), 800_000 + 28_800 + 15_000);
});
test("an unknown model never looks cheap", () => {
  const unknown = rateFor(route("google:brand-new"));
  assert.equal(unknown.basis, "fallback");
  for (const id of ["openai:gpt-6.3-astra", "anthropic:claude-fable-5", "google:gemini-4-carbon"])
    for (const key of ["fresh", "read", "write", "output"])
      assert.ok(unknown.rate[key] >= rateFor(route(id)).rate[key], id + " " + key);
  assert.equal(rateFor(route("constructor:prototype")).basis, "fallback");
  assert.equal(rateFor(route("toString:x"), {}).basis, "fallback");
});
test("an operator price wins, a published catalogue comes second", () => {
  setCatalogRates([["local:vendor/model", catalogRate({ prompt: "0.000001", completion: "0.000002", input_cache_read: "0.0000001" })]]);
  assert.deepEqual(rateFor(route("local:vendor/model")), { basis: "catalog",
    rate: { fresh: 1_000_000, output: 2_000_000, read: 100_000, write: 1_000_000 } });
  assert.equal(rateFor(route("local:vendor/model"), { "local:vendor/model": { input: 0, output: 0 } }).basis, "operator");
  setCatalogRates([]);
  assert.equal(rateFor(route("local:vendor/model")).basis, "fallback");
  for (const pricing of [undefined, null, {}, { prompt: "-1", completion: "-1" }, { prompt: "", completion: "0" }, { prompt: "x", completion: "1" }])
    assert.equal(catalogRate(pricing), undefined, JSON.stringify(pricing));
});
test("the hold covers every possible split of the input", () => {
  for (const id of ["openai:gpt-6.1-sol", "anthropic:claude-opus-5-6", "openai:gpt-4o", "google:brand-new"]) {
    const { rate } = rateFor(route(id));
    const bound = upperBound(300_000, 4_000, rate);
    for (const part of [tokens(300_000, 4_000), tokens(0, 4_000, 300_000), tokens(0, 4_000, 0, 300_000), tokens(100_000, 4_000, 100_000, 100_000)])
      assert.ok(priceOf(part, rate) <= bound, id);
  }
});
test("only a definite refusal costs nothing", () => {
  const paid = route("openai:gpt-6-sol");
  const usage = { eingabe: 1_000, ausgabe: 100, cacheLesen: null, cacheSchreiben: null };
  assert.deepEqual(chargeFor(paid, { usage, failed: false, unreached: false }, {}), { micros: 3_000, basis: "list" });
  assert.deepEqual(chargeFor(paid, { usage, reportedUsd: 0.0012344, failed: false, unreached: false }, {}), { micros: 1_235, basis: "reported" });
  assert.equal(chargeFor(paid, { usage, reportedUsd: 0, failed: false, unreached: false }, {}).basis, "list");
  // Usage from a failed answer was still produced and is charged.
  assert.equal(chargeFor(paid, { usage, status: 500, failed: true, unreached: false }, {}).micros, 3_000);
  for (const status of [400, 401, 404, 429, 500, 503, 529])
    assert.deepEqual(chargeFor(paid, { status, failed: true, unreached: false }, {}), { micros: 0, basis: "refused" });
  for (const status of [undefined, 200, 408, 499, 502, 504])
    assert.equal(chargeFor(paid, { status, failed: true, unreached: false }, {}), undefined, "Status " + status);
  assert.equal(chargeFor(paid, { failed: true, unreached: true }, {}).micros, 0);
  assert.equal(chargeFor(paid, { status: 200, failed: false, unreached: false }, {}), undefined, "Success without usage keeps the hold");
});
test("the estimate stays above real text and ignores image encoding", () => {
  assert.ok(estimateTokens("Grüße aus Köln, bitte antworte kurz.") >= 18);
  assert.ok(estimateTokens({ a: "漢字".repeat(100) }) >= 200);
  const image = estimateTokens([{ url: "data:image/png;base64," + "A".repeat(4_000_000) }]);
  assert.ok(image > 6_000 && image < 7_000);
  assert.ok(estimateTokens("data:text " + "x".repeat(10_000)) > 5_000);
});
test("a run starts only with a useful remainder", () => {
  const budget = (monthlyMicros, remainingMicros, dailyMicros = null) => ({ monthlyMicros, remainingMicros, dailyMicros });
  assert.equal(budgetState(budget(null, 0)), "missing");
  assert.equal(budgetState(budget(0, 0)), "missing");
  assert.equal(budgetState(budget(20_000_000, 500_000)), "available");
  assert.equal(budgetState(budget(20_000_000, 499_999)), "exhausted");
  assert.equal(budgetState(budget(1_000_000, 50_000)), "available");
  assert.equal(budgetState(budget(20_000_000, 60_000, 1_000_000)), "available");
  assert.equal(budgetState(budget(20_000_000, 0, 1_000_000)), "exhausted");
});
