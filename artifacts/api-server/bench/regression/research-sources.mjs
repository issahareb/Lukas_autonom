// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// All examples and web responses are synthetic. No network or provider is needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ResearchSources,
  researchMode,
  researchGuidance,
} from "../../src/lib/research-sources.ts";
import {
  readSourceCard,
  isSourceCard,
} from "@workspace/lukas-core/agent/source-card";

const a = "https://primary.example/prices?v=1";
const b = "https://primary.example/updates";
const c = "https://news.example/entry";
const quote = "The new fee is EUR 12 per month.";
const cited = (url = a, passage = quote) => `“${passage}” [terms](${url})`;
function add(book, kind, url, clip = "") {
  const turn = book.stage();
  turn.observe({ kind, url, clip });
  turn.commit();
}
function card(book, text, requested = true) {
  const step = book.review(text, requested);
  if (!step) return null;
  assert.ok(isSourceCard(step));
  return readSourceCard([step]);
}

test("structured mode is opt-in and does not change ordinary conversations", () => {
  for (const text of [
    "/research fees",
    " /RECHERCHE Preislisten",
    "/research\nquestion",
  ]) {
    assert.equal(researchMode(text), true);
    assert.match(researchGuidance(text), /primary/i);
    assert.match(researchGuidance(text), /conflict/i);
  }
  for (const text of [
    "Please research fees",
    "quote /research",
    "/research",
    "/researcher",
    "hello",
    "/today",
    "yes",
    null,
  ]) {
    assert.equal(researchMode(text), false);
    assert.equal(researchGuidance(text), "");
  }
  const sources = new ResearchSources();
  assert.equal(card(sources, cited(), false), null);
  const empty = card(sources, "No published figure yet");
  assert.deepEqual(empty.links, []);
  assert.equal(empty.truncated, false);
});

test("a listing is not a read, a data block is not page prose and a page is scoped", () => {
  const book = new ResearchSources();
  add(book, "listing", a, quote);
  add(book, "data", b, quote);
  add(book, "page", c, quote);
  const report = card(
    book,
    [cited(a), cited(b), cited(c), cited("https://else.example/post")].join(
      "\n",
    ),
  );
  assert.deepEqual(
    report.links.map((x) => [x.kind, x.quote]),
    [
      ["listing", "unverified"],
      ["data", "unverified"],
      ["page", "found"],
      ["unread", "unverified"],
    ],
  );
  assert.equal(report.repeatedHost, true);
  assert.equal(report.repeatedQuote, false);
  assert.equal(card(new ResearchSources(), cited(c)).links[0].kind, "unread");
  assert.equal(card(book, "Answer without a URL", false), null);
});

test("the exact URL and same-line quote must match a single published page excerpt", () => {
  const book = new ResearchSources();
  add(book, "page", a, "The new fee is EUR 10 per month.");
  add(book, "page", b, quote);
  assert.equal(card(book, cited(a)).links[0].quote, "missing");
  assert.equal(card(book, cited(b)).links[0].quote, "found");
  assert.equal(
    card(book, cited(a.replace("?v=1", "?v=2"))).links[0].kind,
    "unread",
  );
  assert.equal(
    card(book, cited(a.replace("https:", "http:"))).links[0].kind,
    "unread",
  );
  assert.equal(card(book, cited(b + "#other")).links[0].kind, "unread");
  assert.equal(
    card(book, cited(b, quote.toLowerCase())).links[0].quote,
    "missing",
  );
  assert.equal(card(book, cited(b, "EUR 12")).links[0].quote, "unverified");
  assert.equal(card(book, "„" + quote + "“ " + b).links[0].quote, "found");
  assert.equal(card(book, b + "\n“" + quote + "”").links[0].quote, "none");
  assert.ok(
    card(book, cited(b) + " " + a).links.every((x) => x.quote === "unverified"),
  );
  assert.equal(
    card(book, cited(b) + ' "another quoted statement"').links[0].quote,
    "unverified",
  );
});

test("duplicates and shared text do not imply independent support", () => {
  const book = new ResearchSources();
  add(book, "page", a, quote);
  add(book, "page", c, quote);
  const report = card(book, [cited(a), cited(a), cited(c)].join("\n"));
  assert.equal(report.links.length, 3);
  assert.equal(report.repeatedHost, true);
  assert.equal(report.repeatedQuote, true);
  const onlyOne = card(book, cited(a) + "\n" + cited(a));
  assert.equal(onlyOne.repeatedQuote, false);
  assert.equal(onlyOne.repeatedHost, true);
});

test("no quote can span separate fetches, search metadata or unsuccessful work", () => {
  const book = new ResearchSources();
  const failed = book.stage();
  failed.observe({ kind: "page", url: a, clip: quote });
  assert.equal(card(book, cited()).links[0].kind, "unread");
  add(book, "page", a, "The new fee is");
  add(book, "page", a, "EUR 12 per month.");
  const attempt = book.stage();
  attempt.commit();
  attempt.observe({ kind: "page", url: a, clip: quote });
  attempt.commit();
  assert.equal(card(book, cited()).links[0].quote, "missing");
  add(book, "listing", a, quote);
  assert.equal(card(book, cited()).links[0].kind, "page");
});

test("NFC and line wrapping are allowed, missing or different digits are not", () => {
  const book = new ResearchSources();
  add(book, "page", b, "Cafe\u0301 costs 123 EUR\n   per month.");
  assert.equal(
    card(book, cited(b, "Café costs 123 EUR per month.")).links[0].quote,
    "found",
  );
  assert.equal(
    card(book, cited(b, "Café costs 132 EUR per month.")).links[0].quote,
    "missing",
  );
});

test("never store page text, login data, URL paths, fragments, queries or raw model markup in the report", () => {
  const book = new ResearchSources();
  const privateUrl = "https://example.test/PRIVATE_PATH?key=PRIVATE_QUERY";
  add(book, "page", privateUrl, quote);
  add(book, "page", "https://guest:PRIVATE_LOGIN@example.test/", quote);
  const step = book.review(
    cited(privateUrl) +
      "\nhttps://guest:PRIVATE_LOGIN@example.test/\n<script>bad</script>",
    true,
  );
  assert.doesNotMatch(JSON.stringify(step), /PRIVATE_|EUR |script|guest/);
  const view = readSourceCard([step]);
  assert.equal(view.links.filter((l) => l.kind === "page").length, 1);
  assert.equal(view.links[0].host, "example.test");
  assert.equal(readSourceCard([{ ...step, tool: "mcp_call" }]), null);
  assert.equal(readSourceCard([{ ...step, result: "{}" }]), null);
  assert.equal(
    readSourceCard([
      {
        ...step,
        result: JSON.stringify({
          ...view,
          links: [{ host: "<img>", kind: "page", quote: "found" }],
        }),
      },
    ]),
    null,
  );
  assert.equal(readSourceCard([{ ...step, ok: false }]), null);
  assert.equal(readSourceCard([step, step]), null);
});

test("cap report size, skip code examples and never merge adjacent excerpts", () => {
  const book = new ResearchSources();
  add(book, "page", b, quote);
  const rows = [
    "~~~",
    "https://example.test/fake",
    "~~~",
    "`" + a + "`",
    ...Array.from({ length: 25 }, () => cited(b)),
  ];
  const report = card(book, rows.join("\n"));
  assert.equal(report.links.length, 12);
  assert.equal(report.truncated, true);
  assert.ok(report.links.every((x) => x.kind === "page"));
  assert.equal(card(book, "a".repeat(180000) + cited(a)).truncated, true);
});

test("do not remove legal URL characters to obtain a match or combine competing links", () => {
  const book = new ResearchSources();
  add(book, "page", a, quote);
  for (const suffix of [".", ",", ";", "!", ")"]) {
    assert.equal(
      card(book, `“${quote}” ${a}${suffix}`).links[0].kind,
      "unread",
    );
    assert.equal(card(book, cited(a + suffix)).links[0].kind, "unread");
  }
  assert.equal(card(book, cited() + ".").links[0].quote, "found");
  const x = b + "_(2026)";
  add(book, "page", x, quote);
  assert.equal(card(book, cited(x)).links[0].quote, "found");
  assert.equal(card(book, cited(x) + " and " + a).links[0].quote, "unverified");
  assert.equal(
    card(book, cited(x) + " and “unfinished").links[0].quote,
    "unverified",
  );
  assert.equal(card(book, cited(x) + ' "hello"').links[0].quote, "unverified");
  assert.equal(
    card(book, cited(x) + " “" + "a".repeat(513) + "”").links[0].quote,
    "unverified",
  );
});

test("incomplete observations do not produce negative quote verdicts", () => {
  const book = new ResearchSources();
  add(book, "page", a, "x".repeat(17000) + quote);
  const clipped = card(book, cited());
  assert.equal(clipped.truncated, true);
  assert.equal(clipped.links[0].quote, "unverified");
  const many = new ResearchSources();
  const turn = many.stage();
  for (let i = 0; i < 15; i++)
    turn.observe({ kind: "listing", url: c + "/" + i });
  assert.equal(card(many, cited(c), false), null);
  turn.commit();
  assert.equal(card(many, cited(c + "/14")).truncated, true);
  // A cancelled slot with no commit cannot degrade unrelated evidence.
  const closed = new ResearchSources();
  const unused = closed.stage();
  unused.observe({ kind: "page", url: a, clip: "x".repeat(18000) });
  add(closed, "page", b, "Example excerpt.");
  assert.equal(card(closed, cited(b)).links[0].quote, "missing");
  assert.equal(card(closed, cited(b)).truncated, false);
});

test("invalid or unreasonably long citations leave the visible excerpt available", () => {
  const book = new ResearchSources();
  add(book, "page", a, quote);
  const result = card(
    book,
    "https://wrong.example/" + "x".repeat(4096) + "\n" + cited(a),
  );
  assert.equal(result.truncated, true);
  assert.equal(result.links.length, 1);
  assert.equal(result.links[0].quote, "found");
});

test("real reader slicing, rendered fallbacks and search adapters emit evidence without changing model input", async () => {
  const { build } = await import("esbuild");
  const { fileURLToPath } = await import("node:url");
  const { outputFiles } = await build({
    stdin: {
      contents: 'export * from "./web-reader";export * from "./web-search"',
      resolveDir: fileURLToPath(new URL("../../src/lib/", import.meta.url)),
    },
    platform: "node",
    format: "esm",
    bundle: true,
    write: false,
    plugins: [
      {
        name: "offline",
        setup(build) {
          build.onResolve(
            { filter: /^\.\/(network-guard|logger|browser|browser-service)$/ },
            (args) => ({ path: args.path, namespace: "stub" }),
          );
          build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
            contents: `
        export const logger={info(){},warn(){}};
        export const safeFetch=()=>globalThis.mockDocument();
        export const validateDestination=async()=>{};
        export const renderPage=()=>globalThis.mockBrowser();
        export const browserServiceConfigured=()=>true;
        export const browserServiceCall=()=>globalThis.mockSearch();
      `,
          }));
        },
      },
    ],
  });
  const reader = await import(
    "data:text/javascript;base64," +
      Buffer.from(outputFiles[0].contents).toString("base64")
  );
  const old = globalThis.fetch;
  try {
    let calls = 0;
    let body =
      "<p>" +
      quote +
      "</p>" +
      "a".repeat(16000) +
      '<p>Last paragraph belongs to the second excerpt.</p><a href="' +
      c +
      '">Other reference</a>';
    let type = "text/html";
    globalThis.mockDocument = async () => {
      calls++;
      return {
        ok: true,
        status: 200,
        url: b,
        headers: new Headers({ "content-type": type }),
        text: async () => body,
      };
    };
    globalThis.mockBrowser = async () => ({
      ok: true,
      status: 200,
      url: c,
      titel: "Never trust this title",
      text: quote,
      links: [a],
    });
    const book = new ResearchSources();
    async function read(call) {
      const expected = await call();
      const stage = book.stage();
      const actual = await call(stage.observe);
      assert.equal(actual, expected);
      stage.commit();
    }
    await read((observer) => reader.fetchUrl(a, 0, "", observer));
    assert.equal(card(book, cited(a)).links[0].kind, "unread");
    assert.equal(card(book, cited(b)).links[0].quote, "found");
    assert.equal(card(book, cited(c)).links[0].kind, "unread");
    const tail = cited(b, "Last paragraph belongs to the second excerpt.");
    assert.equal(card(book, tail).links[0].quote, "missing");
    await read((observer) => reader.fetchUrl(a, 15000, "", observer));
    assert.equal(card(book, tail).links[0].quote, "found");
    body = "<html></html>";
    await read((observer) => reader.fetchUrl(a, 0, "", observer));
    assert.equal(card(book, cited(c)).links[0].quote, "found");
    assert.equal(
      card(book, cited(c, "Never trust this title")).links[0].quote,
      "missing",
    );
    assert.equal(card(book, cited(a)).links[0].kind, "unread");
    assert.equal(calls, 6);
    const data = new ResearchSources();
    const stage = data.stage();
    body =
      '<script type="application/json">' +
      JSON.stringify({ value: quote, pad: "a".repeat(600) }) +
      "</script>";
    await reader.fetchUrl(a, 0, "", stage.observe);
    stage.commit();
    assert.equal(card(data, cited(b)).links[0].kind, "data");
    const bodyData = new ResearchSources(),
      slot = bodyData.stage();
    body = "<p>" + "b".repeat(600) + "</p>" + body;
    await reader.fetchUrl(a, 0, "", slot.observe);
    slot.commit();
    assert.equal(card(bodyData, cited(b)).links[0].quote, "missing");
    globalThis.mockBrowser = async () => ({
      ok: true,
      status: 404,
      url: a,
      text: quote,
    });
    await read((observer) => reader.browsePage(a, 0, 0, observer));
    assert.equal(card(book, cited(a)).links[0].kind, "unread");
    globalThis.fetch = async () =>
      new Response(
        '<a class="result__a" href="' +
          a +
          '">Title</a><a class="result__snippet">' +
          quote +
          "</a>",
      );
    await read((observer) => reader.webSearch("example", observer));
    assert.equal(card(book, cited(a)).links[0].kind, "listing");
    globalThis.fetch = async () => new Response("", { status: 403 });
    globalThis.mockSearch = async () => ({
      ok: true,
      results: [
        { url: "https://fallback.example/", snippet: quote, title: "Hit" },
      ],
    });
    await read((observer) => reader.webSearch("example", observer));
    assert.equal(
      card(book, cited("https://fallback.example/")).links[0].kind,
      "listing",
    );
  } finally {
    globalThis.fetch = old;
    delete globalThis.mockDocument;
    delete globalThis.mockSearch;
    delete globalThis.mockBrowser;
  }
});
