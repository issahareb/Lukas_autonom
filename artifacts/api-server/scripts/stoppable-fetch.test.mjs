// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// An answer ends with its signal, even if fetch has forgotten the signal after the first bytes.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { stoppableFetch } from "../../../lib/integrations-openai-ai/src/fetch.ts";

const real = globalThis.fetch, bytes = (text) => new TextEncoder().encode(text);
afterEach(() => { globalThis.fetch = real; });
/** A provider that sends one word and then keeps the line open. It does not look at the signal. */
function provider() {
  const seen = { cancelled: undefined, line: undefined };
  globalThis.fetch = async () => new Response(new ReadableStream({ start(line) { seen.line = line; line.enqueue(bytes("word")); }, cancel(reason) { seen.cancelled = reason; } }), { status: 201, statusText: "Made", headers: { "x-request-id": "7" } });
  return seen;
}

test("a stopped answer ends at once and closes the line", async () => {
  const seen = provider(), stop = new AbortController(), response = await stoppableFetch("https://provider.test", { signal: stop.signal });
  assert.deepEqual([response.status, response.statusText, response.headers.get("x-request-id")], [201, "Made", "7"]);
  const reader = response.body.getReader();
  assert.equal(new TextDecoder().decode((await reader.read()).value), "word");
  const next = reader.read(), why = new Error("stop");
  stop.abort(why);
  await assert.rejects(next, why);
  assert.equal(seen.cancelled, why);
});
test("a stop before the first read ends it too", async () => {
  const seen = provider(), why = new Error("early");
  await assert.rejects((await stoppableFetch("https://provider.test", { signal: AbortSignal.abort(why) })).text(), why);
  assert.equal(seen.cancelled, why);
});
test("an answer that runs to its end arrives whole, and a later stop changes nothing", async () => {
  const seen = provider(), stop = new AbortController(), response = await stoppableFetch("https://provider.test", { signal: stop.signal });
  seen.line.enqueue(bytes(" two")); seen.line.close();
  assert.equal(await response.text(), "word two");
  stop.abort();
  assert.equal(seen.cancelled, undefined);
});
test("a broken line stays a broken line, and whoever stops reading closes it", async () => {
  const broken = provider(), response = await stoppableFetch("https://provider.test", { signal: new AbortController().signal }), why = new Error("line");
  const reader = response.body.getReader();
  await reader.read();
  broken.line.error(why);
  await assert.rejects(reader.read(), why);
  const left = provider();
  await (await stoppableFetch("https://provider.test", { signal: new AbortController().signal })).body.cancel("enough");
  assert.equal(left.cancelled, "enough");
});
test("without a signal or a body nothing is changed", async () => {
  const plain = new Response("x"), empty = new Response(null, { status: 204 });
  globalThis.fetch = async (url) => url.endsWith("empty") ? empty : plain;
  assert.equal(await stoppableFetch("https://provider.test/plain"), plain);
  assert.equal(await stoppableFetch("https://provider.test/empty", { signal: new AbortController().signal }), empty);
});
