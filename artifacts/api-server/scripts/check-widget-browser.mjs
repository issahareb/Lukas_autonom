// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Real browser, intercepted example hosts, a loopback preview server, fake speech recognition and audio.
// This check never opens a microphone, calls a model or contacts a website.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { test, before, after } from "node:test";
import { chromium } from "playwright";

const source = readFileSync(new URL("../public/widget.js", import.meta.url), "utf8");
const store = "https://shop.example.test";
const api = "https://lukas.example.test";
let browser;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined });
});
after(() => browser?.close());

async function site(t, { lang = "en", data = "", width = 390, voice = "classic", asr = true, chat } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 844 }, locale: "en-US", serviceWorkers: "block" });
  page.setDefaultTimeout(4500);
  const errors = [], sent = [], unexpected = [];
  page.on("pageerror", e => errors.push(e.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
  });
  const cors = { "access-control-allow-origin": store, "access-control-allow-headers": "content-type" };
  await page.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.href === store + "/") return route.fulfill({ contentType: "text/html",
      body: '<!doctype html><html lang="' + lang + '"><meta charset="utf-8"><title>Shop</title>' +
        '<body><script src="' + api + '/widget.js" data-voice="' + voice + '" ' + data + '></script></body></html>' });
    if (url.href === api + "/widget.js") return route.fulfill({ body: source, contentType: "text/javascript" });
    if (url.origin === api && ["/api/public/chat", "/api/public/tts"].includes(url.pathname)) {
      if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
      sent.push({ href: req.url(), method: req.method(), body: req.postDataJSON(), language: req.headers()["accept-language"] });
      if (url.pathname.endsWith("/tts"))
        return route.fulfill({ contentType: "audio/mpeg", headers: cors, body: Buffer.from([1, 2]) });
      const reply = (await chat?.(sent.length)) ?? { body: 'data: {"content":"Hello, world."}\n\ndata: {"answerComplete":true}\n\n' };
      return route.fulfill({ contentType: "text/event-stream", headers: cors, ...reply });
    }
    unexpected.push(url.href);
    await route.abort();
  });
  await page.addInitScript(asr => {
    window.speech = [];
    window.audioLog = [];
    window.urls = [];
    window.revoked = [];
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = blob => { const url = create(blob); window.urls.push(url); return url; };
    URL.revokeObjectURL = url => { window.revoked.push(url); revoke(url); };
    window.Audio = class {
      constructor(src) { this.src = src; window.audioLog.push(this); }
      play() { this.playing = true; return Promise.resolve(); }
      pause() { this.playing = false; }
      removeAttribute() {}
    };
    window.webkitSpeechRecognition = undefined;
    window.SpeechRecognition = !asr ? undefined : class {
      start() {
        this.stops = 0;
        this.aborts = 0;
        const emit = this.onresult, ended = this.onend;
        this.finish = (text, isFinal = true) =>
          emit({ results: [Object.assign([{ transcript: text }], { isFinal })] });
        this.end = () => ended?.();
        window.speech.push(this);
        if (window.denyStart) throw new DOMException("Test denied", "NotAllowedError");
      }
      abort() { this.aborts++; }
      stop() { this.stops++; }
    };
  }, asr);
  await page.goto(store);
  const open = () => page.locator(".lukas-btn").click();
  const close = () => page.locator(".lukas-close").click();
  const mic = () => page.locator(".lukas-mic").click();
  const send = async text => {
    await page.fill(".lukas-in", text);
    await page.locator(".lukas-send").click();
    await page.waitForFunction(() => !document.querySelector(".lukas-send").disabled);
  };
  return { page, sent, open, close, mic, send };
}

for (const [width, lang, data, english] of [
  [390, "en-GB", "", true], [1440, "de-CH", "", false],
  [390, "en", 'data-lang="de"', false], [320, "de", 'data-lang="EN-us"', true],
]) {
  test("localized, accessible visitor controls at " + width + " px " + lang + " " + data, async t => {
    const { page, open, close, sent } = await site(t, { width, lang, data, voice: "off" });
    const text = sel => page.locator(sel).innerText();
    await open();
    await close();
    await open();
    assert.equal(await page.locator(".lukas-m").count(), 1);
    assert.ok(await page.locator(".lukas-in").evaluate(el => el === el.ownerDocument.activeElement));
    assert.deepEqual(sent, []);
    assert.equal(await page.locator(".lukas-w").getAttribute("lang"), english ? "en" : "de");
    assert.equal(await page.locator(".lukas-btn").getAttribute("aria-expanded"), "true");
    assert.match(await text(".lukas-source"), english ? /Source code/ : /Quellcode/);
    assert.match(await text(".lukas-m"), english ? /ask/i : /frag/i);
    assert.doesNotMatch(await text(".lukas-m"), /Mikro|microphone/i);
    assert.equal(await page.locator(".lukas-mic").isVisible(), false);
    assert.equal(await page.locator(".lukas-in").getAttribute("maxlength"), "2000");
    assert.match(await page.locator(".lukas-in").getAttribute("aria-label"), english ? /message/i : /Nachricht/);
    assert.equal(await page.getByRole("button", { name: english ? "Send" : "Senden", exact: true }).count(), 1);
    assert.equal(await page.getByRole("button", { name: english ? "Close" : "Schließen", exact: true }).count(), 1);
    assert.equal(await page.locator(".lukas-chip").first().innerText(), english ? "What can you do?" : "Was kannst du?");
    assert.ok(await page.locator(".lukas-panel").evaluate(p => p.scrollWidth <= p.clientWidth));
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(".lukas-panel").isVisible(), false);
    assert.equal(await page.locator(".lukas-btn").getAttribute("aria-expanded"), "false");
    assert.ok(await page.locator(".lukas-btn").evaluate(b => b === document.activeElement));
  });
}

for (const action of ["close", "pagehide", "cancel"]) {
  test("late recognition cannot submit after " + action, async t => {
    const { page, open, close, mic, sent } = await site(t);
    await open();
    await page.fill(".lukas-in", "Keep this draft");
    await mic();
    await page.evaluate(() => window.speech[0].finish("private interim", false));
    if (action === "close") await close();
    if (action === "pagehide") await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    if (action === "cancel") await mic();
    await page.evaluate(() => window.speech[0].finish("discard this"));
    if (action === "close") await open();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(sent.length, 0, "a cancelled microphone must never send a late result");
    assert.equal(await page.evaluate(() => window.speech[0].aborts), 1);
    assert.equal(await page.inputValue(".lukas-in"), "Keep this draft");
    assert.equal(await page.locator(".lukas-mic").getAttribute("aria-pressed"), "false");
    await mic();
    await page.evaluate(() => { window.speech[0].end(); window.speech[0].finish("late callback"); });
    assert.equal(await page.locator(".lukas-mic").getAttribute("aria-pressed"), "true");
    assert.equal(sent.length, 0);
  });
}

for (const [language, hostLanguage, speechTag] of [["en", "de", "en-US"], ["de", "en", "de-DE"]])
test("deliberate speech is submitted once and closing stops playback in " + language, async t => {
  const { page, open, close, mic, sent } = await site(t, { lang: hostLanguage, data: 'data-lang="' + language + '"' });
  await open();
  await mic();
  assert.equal(await page.evaluate(() => window.speech[0].lang), speechTag);
  await page.evaluate(() => { window.speech[0].finish("How are you?"); window.speech[0].finish("duplicate"); });
  await page.waitForFunction(() => window.audioLog.some(x => x.playing));
  assert.deepEqual(sent.map(r => [r.method, r.href]), [
    ["POST", api + "/api/public/chat"], ["POST", api + "/api/public/tts"],
  ]);
  assert.equal(sent[0].body.messages[0].content, "How are you?");
  assert.deepEqual(sent[1].body, { text: "Hello, world." });
  assert.deepEqual(sent.map(r => r.language), [language, language], "Explicit widget language reaches both chat and speech");
  assert.equal(await page.evaluate(() => window.speech[0].stops), 1);
  await close();
  assert.ok(await page.evaluate(() => window.audioLog.every(x => !x.playing) &&
    window.urls.length === 1 && window.urls[0] === window.revoked[0]));
});

test("voice permission failure is recoverable and typed input remains usable", async t => {
  const { page, open, mic, send, sent } = await site(t);
  await open();
  await page.evaluate(() => { window.denyStart = true; });
  await mic();
  assert.match(await page.locator(".lukas-status").innerText(), /microphone/i);
  assert.equal(sent.length, 0);
  await send("Typed instead");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.messages[0].content, "Typed instead");
});

test("a failed response cannot become prior context or silently replace a reply", async t => {
  const failures = [
    { status: 429, body: "{}" },
    { body: 'data: {"content":"partial"}\n\ndata: {"error":"Stream failed"}\n\n' },
  ];
  const { page, open, send, sent } = await site(t, { chat: () => failures.shift() });
  await open();
  await send("First failed request");
  const latest = () => page.locator(".lukas-m.a").last().innerText();
  assert.match(await latest(), /too many|limit/i);
  await send("Second failed request");
  assert.match(await latest(), /incomplete|interrupt/i);
  await send("Actual question");
  assert.equal(await latest(), "Hello, world.");
  assert.deepEqual(sent.at(-1).body.messages, [{ role: "user", content: "Actual question" }]);
  assert.equal(sent.length, 3);
});

test("an unmarked end in a framed reply cannot become conversation history", async t => {
  const { page, open, send, sent } = await site(t, { chat: index => index === 1 ? {
    body: 'data: {"requiresCompletion":true}\n\ndata: {"content":"partial"}\n\n',
  } : undefined });
  await open();
  await send("Interrupted upstream");
  assert.match(await page.locator(".lukas-m.a").last().innerText(), /incomplete|interrupt/i);
  await send("A new question");
  assert.deepEqual(sent[1].body.messages, [{ role: "user", content: "A new question" }]);
  assert.equal(sent.length, 2, "no automatic second purchase after an interrupted stream");
});

test("custom labels are literal and missing speech support hides the control", async t => {
  const { page, open, sent } = await site(t, {
    asr: false, data: 'data-title="A &amp; B" data-greeting="Hi &lt;b&gt;there&lt;/b&gt;" data-placeholder="Say hi"',
  });
  await open();
  assert.equal(await page.locator(".lukas-head b").innerText(), "A & B");
  assert.equal(await page.locator(".lukas-m.a").innerText(), "Hi <b>there</b>");
  assert.equal(await page.locator(".lukas-m.a b").count(), 0);
  assert.equal(await page.locator(".lukas-in").getAttribute("placeholder"), "Say hi");
  assert.equal(await page.locator(".lukas-mic").isVisible(), false);
  assert.deepEqual(sent, []);
});
test("disabling a suggestion never disables the visitor's actual answer", async t => {
  const { page, open, send, sent } = await site(t, { data: 'data-suggestions="off"' });
  await open();
  await send("Do not suggest");
  assert.equal(sent[0].body.suggestions, false);
  assert.equal(await page.locator(".lukas-m.a").last().innerText(), "Hello, world.");
});

for (const [width, lang] of [[390, "de"], [1440, "en"]]) {
  test("the install page uses only local sample answers at " + width + "px", async t => {
    // A fresh browser context has no registered workers. Playwright's
    // worker-blocking shim itself reads a forbidden property in opaque frames.
    const page = await browser.newPage({ viewport: { width, height: 844 }, locale: "en-US" });
    t.after(() => page.close());
    const errors = [], outside = [];
    page.setDefaultTimeout(4500);
    page.on("pageerror", e => errors.push(e.message));
    // Opaque srcdoc frames can start fetching before DevTools attaches.
    // A real loopback server observes every request, including those loads.
    const files = ["/widget.js", "/embed-demo.html", "/embed-demo.js", "/embed-demo-example.js", "/embed-demo.css"];
    const server = createServer((req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      if (req.method !== "GET" || !files.includes(url.pathname)) {
        if (url.pathname !== "/favicon.ico") outside.push(req.method + " " + url.pathname);
        res.writeHead(404).end();
        return;
      }
      const filename = new URL("../public" + url.pathname, import.meta.url);
      const contentType = url.pathname.endsWith(".html") ? "text/html" :
        url.pathname.endsWith(".css") ? "text/css" : "text/javascript";
      res.writeHead(200, {
        "Content-Type": contentType + "; charset=utf-8",
        "X-Content-Type-Options": "nosniff", "X-Frame-Options": "SAMEORIGIN",
        "Permissions-Policy": "camera=(), geolocation=(), microphone=(self)",
        "Referrer-Policy": "strict-origin-when-cross-origin",
      }).end(readFileSync(filename));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    }));
    const origin = "http://127.0.0.1:" + server.address().port;
    await page.route(url => url.origin !== origin, route => {
      outside.push(route.request().url());
      return route.abort();
    });
    await page.addInitScript(() => {
      window.copied = "";
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async value => { window.copied = value; } } });
    });
    await page.goto(origin + "/embed-demo.html?lang=" + lang);
    assert.equal(await page.locator("html").getAttribute("lang"), lang);
    assert.equal(await page.locator("iframe").count(), 1);
    const frame = page.frameLocator("#example");
    const snippet = () => page.locator("#snippet").textContent();
    await frame.locator(".lukas-panel.open").waitFor();
    assert.equal(await frame.locator(".lukas-mic").isVisible(), false);
    assert.equal(await frame.locator(".lukas-in").evaluate(el => el === el.ownerDocument.activeElement), false,
      "auto-opening the example must not focus the keyboard or scroll the host page");
    await frame.locator(".lukas-chip").first().click();
    await frame.locator(".lukas-m.a").last().filter({ hasText: /Beispiel|sample/i }).waitFor();
    assert.match(await snippet(), /data-voice="off"/);
    assert.match(await snippet(), /data-suggestions="off"/);
    assert.ok((await snippet()).includes("https://lukas.example.org/widget.js"));
    await page.click("label[for=dark]");
    await frame.locator(".lukas-panel.open").waitFor();
    assert.match(await snippet(), /data-theme="dark"/);
    await frame.locator('script[data-theme="dark"]').waitFor({ state: "attached" });
    assert.equal(await page.evaluate(() => document.activeElement?.tagName === "IFRAME"), false);
    await page.selectOption("#voice", "agent");
    assert.match(await snippet(), /data-voice="agent"/);
    assert.doesNotMatch(await snippet(), /agent-id|TOKEN|API_KEY/);
    assert.equal(await frame.locator(".lukas-mic").isVisible(), false);
    await page.check("#follow");
    assert.doesNotMatch(await snippet(), /data-suggestions="off"/);
    await page.click("#copy");
    assert.equal(await page.evaluate(() => window.copied), await snippet());
    await page.click("#language");
    assert.equal(await page.locator("html").getAttribute("lang"), lang === "en" ? "de" : "en");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await frame.locator(".lukas-panel.open").waitFor();
    assert.deepEqual(outside, []);
    assert.deepEqual(errors, []);
  });
}
