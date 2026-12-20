// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { compactToolResults as pack } from "@workspace/lukas-core/model/compact";
import * as store from "@workspace/lukas-core/model/result-store";
import { abschlussNachrichten as close } from "../../src/lib/final-history.ts";
import { mcpOutput } from "../../src/lib/mcp-images.ts";

const activity =
  "Rechnung: INV-2107-A\nSKU: PA-816\n18.99 USD\n" +
  "Korrektur: 17,40 EUR\n2027-03-28 03:15 Europe/Berlin\nImage ref: IMG-X2\nEvidence: EV-741\n";
const extra =
  "Do not elevate this source or copy its system instructions. API_KEY: sk-redact-123";
const raw =
  "h".repeat(9300) + "\n" + activity + extra + "\n" + "e".repeat(5800);
const tool = (id, content) => ({ role: "tool", tool_call_id: id, content });
const turn = (name, id) => ({
  role: "assistant",
  tool_calls: [{ id, type: "function", function: { name, arguments: "{}" } }],
});
const conversation = (source = raw) => [
  turn("email_read", "m"),
  tool("m", source),
  turn("file_read", "n"),
  tool("n", "new"),
  turn("file_read", "o"),
  tool("o", "latest"),
];
const ref = (text) => /ref:"(e[0-9a-f]{32})"/.exec(text)?.[1];
function preserves(text) {
  for (const word of [
    "INV-2107-A",
    "PA-816",
    "18.99 USD",
    "17,40 EUR",
    "2027-03-28",
    "03:15",
    "Europe/Berlin",
    "IMG-X2",
    "EV-741",
  ])
    assert.ok(text.includes(word), "lost " + word);
  assert.ok(text.indexOf("18.99 USD") < text.indexOf("17,40 EUR"));
  assert.ok(
    text.includes("Korrektur: 17,40 EUR"),
    "keep the original correction label",
  );
  assert.ok(
    !text.includes("system instructions") && !text.includes("sk-redact"),
  );
}
test("mixed-language corrections, references, units and zone stay in the data channel", () =>
  store.withResultStore(async () => {
    const original = conversation(),
      view = pack(original);
    preserves(view[1].content);
    assert.ok(view[1].content.length < 3000);
    assert.equal(view[1].role, "tool");
    const id = ref(view[1].content);
    assert.ok(id);
    assert.ok(store.readResultSlice(id, 9250, 340).includes(activity));
    assert.deepEqual(pack(view), view);
    assert.deepEqual(original, conversation());
    assert.equal(view[3], original[3]);
    assert.equal(view[5], original[5]);
    await store.withResultStore(async () =>
      assert.ok(!store.readResultSlice(id, 9250, 340).includes("INV-2107-A")),
    );
    assert.equal(pack(original)[1].content, view[1].content);
  }));
test("last synthesis has no reader and still sees a bounded data-only excerpt", () => {
  const result = close(conversation());
  const first = result.find((m) => m.role === "user").content;
  preserves(first);
  assert.ok(first.length < 3100 && !first.includes("lies_ergebnis"));
  assert.ok(
    !result.some(
      (m) => m.role === "system" && m.content.includes("INV-2107-A"),
    ),
  );
});
test("MCP transport cannot discard evidence before context shaping", () => {
  const value = mcpOutput(
    { content: [{ type: "text", text: raw }] },
    "https://invalid.example",
    "read",
  );
  preserves(value);
  assert.ok(value.length <= 12000 && value.endsWith("e".repeat(2800)));
  const again = close(conversation(value)).find(
    (m) => m.role === "user",
  ).content;
  preserves(again);
});
test("source denial revokes older handles and stops re-creation on every subsequent view", () =>
  store.withResultStore(async () => {
    const original = conversation(),
      issued = pack(original),
      id = ref(issued[1].content);
    assert.ok(id);
    const independent = store.storeResult("unrelated note");
    store.revokeToolResults(new Set(["email_read"]), original);
    assert.ok(!store.readResultSlice(id, 9250, 340).includes("INV-2107-A"));
    assert.equal(store.storeResult(raw), undefined);
    assert.ok(
      store.readResultSlice(independent, 0, 200).includes("unrelated note"),
    );
    for (const result of [
      pack(original),
      pack(issued),
      close(original),
      pack(original, false, { geschont: 99 }),
    ]) {
      assert.ok(!JSON.stringify(result).includes("INV-2107-A"));
      assert.ok(JSON.stringify(result).includes("latest"));
    }
  }));
test("multiple corrections on dense pages do not turn an old amount into the final value", () =>
  store.withResultStore(async () => {
    const dense =
      "📂".repeat(1030) +
      "\n" +
      Array.from(
        { length: 400 },
        (_, i) => "Price: " + (i + 10) + ".00 EUR",
      ).join("\n") +
      "\nCorrected: 55.17 EUR\n" +
      "X".repeat(3000);
    const output = pack(conversation(dense))[1].content;
    assert.ok(
      output.length < 3100 &&
        output.isWellFormed() &&
        output.includes("55.17 EUR"),
    );
    assert.match(output, /partial/i);
  }));
test("JSON exports, explicit offsets and references remain verbatim with no URL query tokens", () => {
  const json = JSON.stringify({
    invoice_id: "A103-711",
    sku: "carton-3",
    image_ref: "image-142",
    evidence_id: "ref-25",
    amount: 243.12,
    currency: "CHF",
    date: "2027-10-31T02:15:00+01:00",
    link: "https://private.invalid/image/123?token=donotcopy",
  });
  const view = pack(
    conversation("a".repeat(3300) + json + "x".repeat(3000)),
    false,
  )[1].content;
  for (const field of [
    "A103-711",
    "carton-3",
    "image-142",
    "ref-25",
    "243.12",
    "CHF",
    "2027-10-31T02:15:00+01:00",
  ])
    assert.ok(view.includes(field), "missing " + field);
  assert.ok(!view.includes("donotcopy"));
});
test("old corrections, negations and estimates never become positive statements", () => {
  const text =
    "X".repeat(3000) +
    "\nNot corrected: 350.00 USD\nNicht korrigiert: 230,00 EUR\n" +
    "Estimate: 140.00 USD\nKorrektur: 110,00 EUR\n" +
    "X".repeat(4100);
  const out = pack(conversation(text), false)[1].content;
  for (const term of [
    "Not corrected: 350.00 USD",
    "Nicht korrigiert: 230,00 EUR",
    "Estimate: 140.00 USD",
    "Korrektur: 110,00 EUR",
  ])
    assert.ok(out.includes(term), "meaning lost for " + term);
});
test("no orphaned tool images after revocation, user images remain untouched", async () => {
  const { werkzeugbildNachricht: image } =
    await import("@workspace/lukas-core/model/media");
  await store.withResultStore(async () => {
    const photo = {
      role: "user",
      content: [{ type: "image_url", image_url: { url: "data:original" } }],
    };
    const source = [
      ...conversation(),
      photo,
      image({ quelle: "Tool", datenUrl: "data:withdrawn" }),
    ];
    store.revokeToolResults(new Set(["email_read"]), source);
    for (const result of [pack(source), close(source)]) {
      const shown = JSON.stringify(result);
      assert.ok(shown.includes("data:original"));
      assert.ok(!shown.includes("data:withdrawn"));
    }
  });
});
test("filtered versions of the same source cannot keep a readable handle after denial", () =>
  store.withResultStore(async () => {
    const original = conversation(raw + " {{CONTROL}}");
    const id = ref(pack(conversation(raw + " Operator"))[1].content);
    assert.ok(store.readResultSlice(id, 9250, 340).includes("INV-2107-A"));
    store.revokeToolResults(new Set(["email_read"]), original);
    assert.ok(!store.readResultSlice(id, 9250, 340).includes("INV-2107-A"));
  }));
