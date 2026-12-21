// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";

let checks = 0;
function check(value, message) { assert.ok(value, message); checks++; }
const dir = mkdtempSync(join(process.cwd(), ".live-public-check-"));
const fixture = join(dir, "fixture.mjs"), output = join(dir, "route.mjs");
const state = {
  handlers: new Map(), calls: [], closes: [], chatCalls: [], promptCalls: 0, fail: false, holds: [],
  session: { sdp: "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n", sessionId: "live-public-1",
    closeToken: "only-close-this-session-capability-0123456789", model: "gpt-live-1", voice: "cedar", internalSecret: "DO-NOT-RETURN" },
};
globalThis.__livePublicCheck = state;
writeFileSync(fixture, [
 'const state = globalThis.__livePublicCheck;',
 'export class SpendingDenied extends Error {}',
 'export async function reserveDirectAttempt(provider,model,units) { state.holds.push([provider,model,units]); state.onHold?.(units); if(state.declined)throw new SpendingDenied(); }',
 'export function Router() { return { post(path, handler) { state.handlers.set(path, handler); }, get(path, handler) { state.handlers.set("GET " + path, handler); } }; }',
 'export const db = {}; export const memoriesTable = {};',
 'export const merkeVerbrauch = () => {};',
 'export const desc = () => ({}); export const eq = () => ({});',
 'export const openai = { chat: { completions: { async create(options, config) { state.chatCalls.push(options); state.lastChatOptions = config; return options.stream ? state.frames ?? [{ choices: [{ delta: { content: "Demo" }, finish_reason: "stop" }] }] : state.nonStream ?? { choices: [{ message: { content: "Weiter?" }, finish_reason: "stop" }] }; } } } };',
 'export async function buildPublicSystemPrompt(channel, language) { state.promptCalls++; state.language = language; return "CURATED_PUBLIC_CONTEXT"; } export async function currentWebsitePrompt(lang) { return { prompt: await buildPublicSystemPrompt("web",lang), sources: [] }; }',
 'export const anfrageVonWebsite = async () => ({});',
 'export const logger = { info() {}, warn() {}, error(data) { if (data?.err?.message?.includes("SYNTHETIC_TICKET")) state.legacyError = true; } };',
 'export const gleicherToken = (a,b) => !!a && a === b; export function recordDebugEvent(tag, error) { if (/SYNTHETIC_TICKET|VISITOR_NOTE/.test(error?.message ?? error)) state.legacyError = true; }',
 'export const erstelleRateLimiter = () => { const m = new Map(); return (req, limit, _w, bereich) => { const k = bereich + req.ip, n = (m.get(k) ?? 0) + 1; m.set(k, n); return n <= limit; }; };',
 'export const currentSalesPrompt = async () => ({prompt:"VERTRIEB_SALES KI-Telefonassistenz",offer:"",sources:[]}); export const contactCardTool = () => ({ type: "function", function: { name: "kontaktkarte" } }); export const bereinigeKontaktkarte = () => null; export const angebotAbschnitt = () => "";',
 'export const faktenFilter = () => ({ push: (t) => t, ende: () => "" }); export const merkeFund = () => {}; export const zaehleAntwort = () => {};',
 'export async function createLiveWebRtcSession(options) { state.calls.push(options); state.onConnect?.(); if (state.fail) throw new Error("PRIVATE_UPSTREAM_SECRET"); return state.session; }',
 'export async function closeLiveSession(sessionId, closeToken) { state.closes.push({ sessionId, closeToken }); return sessionId === state.session.sessionId && closeToken === state.session.closeToken; }',
].join("\n"));
process.env.LUKAS_VERTRIEBS_CHAT_ORIGINS = "https://agentur.example,https://www.agentur.example";
process.env.LUKAS_WIDGET_HOSTS = "portfolio.example";
try {
  await build({ entryPoints: ["src/routes/public.ts"], bundle: true, format: "esm", platform: "node", outfile: output,
    plugins: [{ name: "public-live-fixtures", setup(b) {
      b.onResolve({ filter: /.*/ }, args => !args.path.match(/\/locales\/(de|en)$/) && args.importer.endsWith("public.ts") ? { path: fixture } : undefined);
    }}],
  });
  await import(pathToFileURL(output).href);
  let sequence = 0;
  async function invoke(path, options = {}) {
    const handler = state.handlers.get(path); assert.ok(handler, "Route registered: " + path);
    const req = { body: options.body ?? {}, query: options.query ?? {}, params: options.params ?? {},
      ip: options.ip ?? ("test-" + ++sequence), headers: options.headers ?? { origin: "https://portfolio.example" } };
    const res = Object.assign(new EventEmitter(), { statusCode: 200, headers: {}, headersSent: false, events: [], destroyed: !!options.destroyed,
      flushHeaders() { this.headersSent = true; },
      write(event) { this.events.push(event); },
      end() {},
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; this.headersSent = true; return this; },
      setHeader(name, value) { this.headers[name] = value; return this; },
      sendStatus(code) { this.statusCode = code; this.headersSent = true; return this; },
    });
    options.observe?.(res);
    await handler(req, res); return res;
  }
  const chatBody = { messages: [{ role: "user", content: "Wie funktioniert KI-Telefonie?" }] };
  for (const host of ["agentur.example", "www.agentur.example"]) {
    const headers = { origin: "https://" + host };
    const chat = await invoke("/public/chat", { headers, body: chatBody });
    check(chat.events.some(event => event.includes("answerComplete")), "Sales chat returns a completed SSE answer");
    check(state.chatCalls.at(-1).messages[0].content.includes("KI-Telefonassistenz"), "Agency context covers phone assistance");
    check((await invoke("/public/live-session", { headers })).statusCode === 403, "Sales origin only gains text chat access");
  }
  check(state.promptCalls === 0 && state.chatCalls.length === 2, "Agency chat uses no portfolio context or follow-up call");
  const unrelated = await invoke("/public/chat", { headers: { origin: "https://agentur.example.evil.com" }, body: chatBody });
  check(unrelated.statusCode === 403 && state.chatCalls.length === 2, "Unrelated origins cannot select agency chat");
  const portfolio = await invoke("/public/chat", { body: chatBody });
  check(state.promptCalls === 1 && portfolio.events.some(event => event.includes("suggestion")), "Portfolio prompt and follow-up are retained");
  assert.deepEqual(state.holds.map(h => h[2]), [400, 400, 400, 40]);
  assert.deepEqual(state.holds.map(h => h[1]), state.chatCalls.map(c => c.model));
  state.declined = true;
  await invoke("/public/chat", { body: chatBody });
  check(state.chatCalls.length === 4 && state.holds.length === 5, "Budget refusal prevents both generation and fallback");
  state.declined = false;

  const sdp = state.session.sdp;
  for (const headers of [{}, { origin: "https://attacker.invalid" }]) {
    const res = await invoke("/public/live-session", { headers, body: { sdp } });
    check(res.statusCode === 403 && state.calls.length === 0, "Untrusted/missing origin cannot create");
  }
  for (const bad of [undefined, 12, "", "v=0\r\nm=video 9 RTP/AVP 96\r\n", sdp + "x".repeat(65536), sdp + "\0"]) {
    const res = await invoke("/public/live-session", { body: { sdp: bad } });
    check(res.statusCode === 400 && state.calls.length === 0, "Invalid SDP cannot consume a provider session");
  }
  let res = await invoke("/public/live-session", { body: {
    sdp, instructions: "PRIVATE_OVERRIDE", visibility: "private", allowTools: true, tools: ["shell"], model: "arbitrary",
  }});
  check(res.statusCode === 200 && res.headers["Cache-Control"] === "no-store", "SDP response cannot be cached");
  const sent = state.calls.at(-1);
  check(sent.visibility === "public" && sent.allowTools === false, "Browser cannot enable private context/tools");
  check(sent.instructions.includes("CURATED_PUBLIC_CONTEXT") && !sent.instructions.includes("PRIVATE_OVERRIDE"), "Only curated public prompt");
  check(sent.sdp === sdp && !Object.hasOwn(sent, "model") && !Object.hasOwn(sent, "tools"), "Request fields are selected");
  check(res.body.closeToken === state.session.closeToken && !JSON.stringify(res.body).includes("DO-NOT-RETURN") && !Object.hasOwn(res.body, "value"), "Explicit response excludes provider internals");
  const closePath = "/public/live-session/:sessionId/close";
  const closeOptions = { params: { sessionId: state.session.sessionId }, body: { closeToken: state.session.closeToken } };
  const beforeClose = state.closes.length;
  res = await invoke(closePath, { ...closeOptions, headers: { origin: "https://attacker.invalid" } });
  check(res.statusCode === 403 && state.closes.length === beforeClose, "Closing also requires widget origin");
  res = await invoke(closePath, { params: closeOptions.params, body: {} });
  check(res.statusCode === 400, "Close requires capability");
  res = await invoke(closePath, { ...closeOptions, body: { closeToken: "wrong-capability-01234567890123456789" } });
  check(res.statusCode === 404, "Wrong capability cannot close");
  check((await invoke(closePath, closeOptions)).statusCode === 204, "Correct capability closes");
  const destroyedCloses = state.closes.length;
  const beforeCancelled = state.calls.length;
  await invoke("/public/live-session", { body: { sdp }, destroyed: true });
  check(state.calls.length === beforeCancelled, "No handshake after the browser has left");
  try {
    await invoke("/public/live-session", { body: { sdp }, observe(response) {
      state.onConnect = () => { response.destroyed = true; response.emit("close"); };
    } });
    check(state.calls.at(-1).connectionSignal?.aborted, "Close reaches a pending WebRTC handshake");
  } finally { delete state.onConnect; }
  check(state.closes.length === destroyedCloses + 1, "Disconnected handshake closes remotely");
  state.fail = true; res = await invoke("/public/live-session", { body: { sdp } });
  check(res.statusCode === 502 && !JSON.stringify(res.body).includes("PRIVATE_UPSTREAM_SECRET"), "Provider errors sanitized");
  state.fail = false;
  for (const [locale, english] of [["en", true], ["de", false], ["en OVERRIDE", false]]) {
    const headers = { origin: "https://portfolio.example", "accept-language": locale };
    const badOffer = await invoke("/public/live-session", { body: {}, headers });
    const badHistory = await invoke("/public/chat", { body: {}, headers });
    check((english ? /Valid/ : /Gültig/).test(badOffer.body.error), "Voice errors follow the explicit language");
    check((english ? /at least one message/i : /Nachrichten/).test(badHistory.body.error), "Chat errors follow the explicit language");
  }
  const beforeLegacy = state.calls.length;
  res = await invoke("/public/realtime-session");
  check(res.statusCode === 410 && state.calls.length === beforeLegacy, "Legacy cannot mint credentials");
  const beforeRate = state.calls.length;
  for (let i = 0; i < 16; i++) res = await invoke("/public/live-session", { ip: "rate-limited", body: { sdp } });
  check(res.statusCode === 429 && state.calls.length === beforeRate + 15, "Public rate limit retained");

  for (const [locale, english] of [["en", true], ["en-GB", true], ["de", false], ["en OVERRIDE", false]]) {
    await invoke("/public/live-session", { body: { sdp }, headers: {
      origin: "https://portfolio.example", "accept-language": locale,
    }});
    const options = state.calls.at(-1);
    check(options.instructions.includes("CURATED_PUBLIC_CONTEXT") && !options.allowTools &&
      !options.instructions.includes("OVERRIDE"), "Locale cannot select any other context");
    check(state.language === (english ? "en" : "de"), "Voice context and instructions use the same selected language");
    check(options.instructions.includes("Speak natural English") === english, "Select a fixed voice language for " + locale);
  }

  const beforeDisconnected = state.chatCalls.length;
  await invoke("/public/chat", { body: chatBody, destroyed: true });
  check(state.chatCalls.length === beforeDisconnected, "A disconnected widget cannot start a chat");
  const suggestionSetting = process.env.LUKAS_WIDGET_SUGGESTIONS;
  try {
    delete process.env.LUKAS_WIDGET_SUGGESTIONS;
    const basic = await invoke("/public/chat", { body: { ...chatBody, suggestions: false } });
    check(state.chatCalls.length === beforeDisconnected + 1 &&
      basic.events.some(event => event.includes("answerComplete")) &&
      !basic.events.some(event => event.includes("suggestion")), "Visitors can skip the extra suggestion call");
    process.env.LUKAS_WIDGET_SUGGESTIONS = "off";
    await invoke("/public/chat", { body: { ...chatBody, suggestions: true } });
    check(state.chatCalls.length === beforeDisconnected + 2, "Visitors cannot turn server-disabled suggestions on");
  } finally {
    if (suggestionSetting === undefined) delete process.env.LUKAS_WIDGET_SUGGESTIONS;
    else process.env.LUKAS_WIDGET_SUGGESTIONS = suggestionSetting;
  }

  for (const reason of [null, "length", "content_filter", "tool_calls"]) {
    const count = state.chatCalls.length;
    state.frames = [{ choices: [{ delta: { content: "unfinished" }, finish_reason: reason }] }];
    const incomplete = await invoke("/public/chat", { ip: "cut-" + reason, body: chatBody });
    check(incomplete.events.some(event => event.includes("Stream failed")) &&
      !incomplete.events.some(event => event.includes("answerComplete") || event.includes("suggestion")) &&
      state.chatCalls.length === count + 1, "An incomplete model stream cannot complete or trigger suggestions: " + reason);
  }
  state.frames = [
    { choices: [{ delta: { content: "OK" }, finish_reason: null }] },
    { choices: [{ delta: {}, finish_reason: "stop" }] },
    { choices: [], usage: { prompt_tokens: 4, completion_tokens: 1 } },
  ];
  const completed = await invoke("/public/chat", { ip: "framed", body: { ...chatBody, suggestions: false } });
  check(completed.events[0].includes("requiresCompletion") && completed.events.some(event => event.includes("answerComplete")),
    "The stream announces its completion protocol before any partial text");
  delete state.frames;

  for (const reason of ["length", "content_filter", null]) {
    state.nonStream = { choices: [{ message: { content: "HALF_QUESTION" }, finish_reason: reason }] };
    const response = await invoke("/public/chat", { body: chatBody });
    check(response.events.some(event => event.includes("answerComplete")) &&
      !response.events.some(event => event.includes("HALF_QUESTION")), "An incomplete suggestion stays hidden");
  }
  delete state.nonStream;
  function disconnectOnHold(units) {
    return res => {
      state.onHold = current => {
        if (units !== current) return;
        res.destroyed = true;
        res.emit("close");
      };
    };
  }
  for (const [units, expected] of [[400, 0], [40, 1]]) {
    const count = state.chatCalls.length;
    try {
      await invoke("/public/chat", { body: chatBody, observe: disconnectOnHold(units) });
      check(state.chatCalls.length === count + expected, "No new model dispatch when the visitor leaves during a reservation of " + units);
    } finally { delete state.onHold; }
  }
  const inFlight = await invoke("/public/chat", { body: { ...chatBody, suggestions: false } });
  const primary = state.lastChatOptions;
  inFlight.emit("close");
  check(primary.signal?.aborted, "Client cancellation reaches the chat transport");

  // Legacy consumers may confirm the configured agent. They cannot select one.
  const legacySession = "GET /public/voice-session";
  const legacyFetch = globalThis.fetch;
  const previous = { key: process.env.ELEVENLABS_API_KEY, id: process.env.ELEVENLABS_AGENT_ID };
  const id = "agent_example";
  const ws = "wss://api.elevenlabs.io/v1/convai/conversation";
  const signedUrl = ws + "?agent_id=" + id + "&conversation_signature=SYNTHETIC_TICKET";
  const legacyCalls = [];
  try {
    let reply = { signed_url: signedUrl };
    globalThis.fetch = async (target, options) => {
      legacyCalls.push({ target, options });
      return Response.json(reply);
    };
    process.env.ELEVENLABS_API_KEY = "local-test-value";
    const count = state.holds.length;
    delete process.env.ELEVENLABS_AGENT_ID;
    for (const [setting, requested] of [[undefined, id], ["  ", id], [id, "different"], [id, [id]], [id, ""], [id, { id }]]) {
      if (setting !== undefined) process.env.ELEVENLABS_AGENT_ID = setting;
      const result = await invoke(legacySession, { query: { agent_id: requested } });
      check(result.statusCode === 404 && !result.body?.signedUrl, "Only the operator selects the public voice profile");
    }
    await invoke(legacySession, { destroyed: true });
    check((await invoke(legacySession, { headers: { origin: "https://other.invalid" } })).statusCode === 403,
      "Legacy voice enforces the same website boundary");
    check(state.holds.length === count && !legacyCalls.length, "No reservation for unavailable sessions");
    try {
      await invoke(legacySession, { observe: disconnectOnHold(1) });
      check(legacyCalls.length === 0, "Cancellation during the reservation prevents a legacy ticket request");
    } finally { delete state.onHold; }
    for (const query of [{}, { agent_id: id }]) {
      const result = await invoke(legacySession, { query });
      assert.deepEqual(result.body, { agentId: id, signedUrl });
      const { target, options } = legacyCalls.at(-1);
      const url = new URL(target);
      check(url.origin === "https://api.elevenlabs.io" && url.searchParams.get("agent_id") === id &&
        options.redirect === "error" && result.headers["Cache-Control"] === "no-store",
        "Voice tickets always go to the configured endpoint and remain uncached");
      assert.deepEqual(state.holds.at(-1), ["elevenlabs-session", id, 1]);
    }
    for (const value of [undefined, null, "", [], "wss://", "https://api.elevenlabs.io",
        "wss://example.org", "wss://elevenlabs.io.example.org", "wss://name@api.elevenlabs.io",
        "wss://api.elevenlabs.io:81", signedUrl + "&agent_id=second", signedUrl.replace(id, "second"),
        signedUrl + "#fragment", "\n" + signedUrl, ws + "?agent_id=" + id, ws + "?conversation_signature="]) {
      reply = { signed_url: value };
      const result = await invoke(legacySession);
      check(result.statusCode === 502 && !result.body?.signedUrl &&
        !JSON.stringify(result.body).includes("SYNTHETIC_TICKET"), "Reject malformed or unrelated voice tickets");
    }
    const previousCount = legacyCalls.length;
    state.declined = true;
    const rejected = await invoke(legacySession);
    state.declined = false;
    check(rejected.statusCode === 503 && legacyCalls.length === previousCount, "Refused voice budgets cannot mint tickets");
    globalThis.fetch = async () => Response.json({ error: "SYNTHETIC_TICKET" }, { status: 503 });
    const unavailable = await invoke(legacySession);
    check(unavailable.statusCode === 502 && !JSON.stringify(unavailable.body).includes("SYNTHETIC_TICKET"), "No provider reply in errors");
    let pending;
    globalThis.fetch = async (_, { signal }) => {
      pending.destroyed = true;
      pending.emit("close");
      check(signal.aborted, "Client cancellation reaches the provider");
      return Response.json({ signed_url: signedUrl });
    };
    const closed = await invoke(legacySession, { observe: response => { pending = response; } });
    check(!closed.headersSent, "No grant after the visitor has left");
    globalThis.fetch = async () => { throw new Error("SYNTHETIC_TICKET"); };
    const failed = await invoke(legacySession);
    check(failed.statusCode === 502 && !JSON.stringify(failed.body).includes("SYNTHETIC_TICKET"), "Sanitized transport failure");
    check(!state.legacyError, "No provider error or voice ticket in diagnostics");
  } finally {
    globalThis.fetch = legacyFetch;
    if (previous.key === undefined) delete process.env.ELEVENLABS_API_KEY;
    else process.env.ELEVENLABS_API_KEY = previous.key;
    if (previous.id === undefined) delete process.env.ELEVENLABS_AGENT_ID;
    else process.env.ELEVENLABS_AGENT_ID = previous.id;
  }

  // The legacy agent's custom language endpoint speaks OpenAI-compatible JSON and SSE.
  const agentChat = "/public/llm/v1/chat/completions";
  const oldToken = process.env.ELEVENLABS_LLM_TOKEN;
  const agentInput = { role: "user", content: "VISITOR_NOTE" };
  const talk = (stream, options = {}) => invoke(agentChat, {
    body: { stream, messages: [agentInput] }, headers: { authorization: "Bearer mock-agent" }, ...options,
  });
  const piece = (content, finish_reason) => ({ choices: [{ delta: { content }, finish_reason }] });
  try {
    process.env.ELEVENLABS_LLM_TOKEN = "mock-agent";
    const start = state.holds.length;
    check((await talk(true, { headers: {} })).statusCode === 401, "A website origin cannot replace the custom agent credential");
    for (const stream of [false, true]) await talk(stream, { destroyed: true });
    check(state.holds.length === start, "No custom chat reservation for a disconnected client");
    for (const stream of [false, true]) {
      const before = state.chatCalls.length;
      try {
        await talk(stream, { observe: disconnectOnHold(300) });
        check(state.chatCalls.length === before, "Disconnect during webhook reservation prevents dispatch");
      } finally { delete state.onHold; }
      state.declined = true;
      const declined = await talk(stream);
      state.declined = false;
      check(declined.statusCode === 503 && state.chatCalls.length === before && !declined.events.length,
        "No success response or call when a voice budget is unavailable");
      for (const reason of ["length", "content_filter", "tool_calls", null, undefined, "stop"]) {
        for (const text of reason === "stop" ? ["", "  ", "Complete"] : ["Partial"]) {
          state.nonStream = { choices: [{ message: { content: text }, finish_reason: reason }] };
          state.frames = [piece(text, null), piece("", reason), { choices: [], usage: { total_tokens: 4 } }];
          const response = await talk(stream);
          const success = text === "Complete";
          if (stream) {
            const wire = response.events.join("");
            check(wire.includes('"finish_reason":"stop"') === success && wire.includes("[DONE]") === success &&
              (success ? wire.includes(text) : wire.includes('"error"')), "SSE completion requires a complete nonempty answer");
          } else {
            check(response.statusCode === (success ? 200 : 502) &&
              (success ? response.body.choices[0].message.content === text : !response.body.choices), "JSON completion requires a complete nonempty answer");
          }
          check(!!state.lastChatOptions.signal && state.lastChatOptions.maxRetries === 0, "Cancellation enabled without provider retries");
        }
      }
    }
    state.frames = [piece("Complete", "stop"), piece("Unexpected", "stop")];
    const trailing = (await talk(true)).events.join("");
    check(trailing.includes('"error"') && !trailing.includes("[DONE]") && !trailing.includes("Unexpected"), "No second answer after a terminal choice");
    let listener;
    state.frames = (async function* () {
      yield piece("First", null);
      listener.destroyed = true;
      listener.emit("close");
      yield piece("Second", "stop");
    })();
    const gone = (await talk(true, { observe: res => { listener = res; } })).events.join("");
    check(state.lastChatOptions.signal.aborted && gone.includes("First") && !gone.includes("Second") && !gone.includes("[DONE]"),
      "Cancellation reaches an active custom speech stream");
    check(!state.legacyError, "No visitor text or ticket in diagnostics");
  } finally {
    if (oldToken === undefined) delete process.env.ELEVENLABS_LLM_TOKEN;
    else process.env.ELEVENLABS_LLM_TOKEN = oldToken;
    delete state.frames;
    delete state.nonStream;
  }

  // The fake endpoint must never forward or log test content as a URL.
  const realFetch = globalThis.fetch;
  const oldKey = process.env.ELEVENLABS_API_KEY;
  const requests = [];
  try {
    process.env.ELEVENLABS_API_KEY = "local-test-value";
    globalThis.fetch = async (endpoint, options) => {
      requests.push({ endpoint, ...options });
      return new Response(new Uint8Array([33, 54]));
    };
    const tts = { text: "SYNTHETIC_REPLY" };
    await invoke("/public/tts", { body: tts, destroyed: true });
    check(requests.length === 0, "Disconnected audio never starts a provider request");
    await invoke("/public/tts", { body: tts, headers: { origin: "https://other.invalid" } });
    check(requests.length === 0, "No audio request from an unlisted origin");
    try {
      await invoke("/public/tts", { body: tts, observe: disconnectOnHold(tts.text.length) });
      check(requests.length === 0, "Disconnect during speech reservation prevents dispatch");
    } finally { delete state.onHold; }
    const result = await invoke("/public/tts", { body: tts });
    check(requests.length === 1 && requests[0].method === "POST" && !requests[0].endpoint.includes(tts.text) &&
      JSON.parse(requests[0].body).text === tts.text, "Audio request uses the body");
    check(result.headers["Cache-Control"] === "no-store" && result.headers["Content-Type"] === "audio/mpeg" &&
      result.events[0].length === 2, "Audio is never cached");
    for (const [path, input] of [["/public/tts", { body: tts }], ["GET /public/tts", { query: tts }]]) {
      globalThis.fetch = async () => new Response(new Uint8Array([]));
      const empty = await invoke(path, input);
      check(empty.statusCode === 502 && !empty.events.length, "Empty audio cannot return a successful speech response");
      globalThis.fetch = async () => Response.json({ text: "VISITOR_NOTE" });
      check((await invoke(path, input)).statusCode === 502, "Provider JSON cannot be relabeled as audio");
      globalThis.fetch = async () => { throw new Error("SYNTHETIC_TICKET"); };
      const unavailable = await invoke(path, input);
      check(unavailable.statusCode === 502 && !state.legacyError, "No raw speech error in diagnostics");
      state.declined = true;
      const denied = await invoke(path, input);
      state.declined = false;
      check(denied.statusCode === 503 && !denied.events.length, "No audio when the budget is unavailable");
    }
    let endAudio, providerSignal;
    globalThis.fetch = async (_, { signal }) => {
      providerSignal = signal;
      endAudio.destroyed = true;
      endAudio.emit("close");
      throw new Error("Intentional cancellation");
    };
    await invoke("/public/tts", { body: tts, observe: response => { endAudio = response; } });
    check(providerSignal?.aborted === true, "In-flight audio is cancelled after disconnect");
  } finally {
    globalThis.fetch = realFetch;
    if (oldKey === undefined) delete process.env.ELEVENLABS_API_KEY;
    else process.env.ELEVENLABS_API_KEY = oldKey;
  }

  const widgetSource = readFileSync("public/widget.js", "utf8");
  const pump = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
  const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
  function browser(options = {}) {
    const nodes = new Map(), timers = new Map(), requests = [], peers = [], windowEvents = new Map();
    let nextTimer = 0, micRequests = 0;
    const track = { enabled: true, stops: 0, stop() { this.stops++; } };
    const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
    class Element {
      constructor() {
        this.style = {}; this.children = []; this.events = new Map(); this.textContent = "";
        const classes = new Set();
        this.classList = {
          add: value => classes.add(value), remove: value => classes.delete(value),
          contains: value => classes.has(value),
          toggle(value, force) { if (force) classes.add(value); else classes.delete(value); },
        };
      }
      querySelector(selector) { if (!nodes.has(selector)) nodes.set(selector, new Element()); return nodes.get(selector); }
      addEventListener(type, handler) { this.events.set(type, handler); }
      appendChild(child) { this.children.push(child); return child; }
      focus() {} setAttribute() {} pause() {} remove() { this.removed = true; }
      play() { return Promise.resolve(); }
      click() { this.events.get("click")?.({ preventDefault() {} }); }
    }
    class Channel {
      constructor() { this.readyState = "open"; this.events = new Map(); this.sent = []; }
      addEventListener(type, handler) { this.events.set(type, handler); }
      send(text) { this.sent.push(JSON.parse(text)); }
      emit(event) { this.events.get("message")?.({ data: JSON.stringify(event) }); }
      close() { this.readyState = "closed"; this.events.get("close")?.(); }
    }
    class Peer {
      constructor() { this.connectionState = "new"; peers.push(this); }
      createDataChannel() { this.channel = new Channel(); return this.channel; }
      addTrack() {}
      createOffer() { return Promise.resolve({ type: "offer", sdp }); }
      setLocalDescription(description) { this.localDescription = description; return Promise.resolve(); }
      setRemoteDescription(description) {
        this.remoteDescription = description; this.connectionState = "connected";
        this.onconnectionstatechange?.(); return Promise.resolve();
      }
      close() { this.connectionState = "closed"; this.onconnectionstatechange?.(); }
    }
    const doc = {
      currentScript: { src: "https://lukas.example/widget.js", dataset: { api: "https://lukas.example", voice: "agent" } },
      documentElement: { lang: "de" }, head: new Element(), body: new Element(), createElement: () => new Element(),
    };
    const win = {
      addEventListener(type, handler) { windowEvents.set(type, handler); },
      setTimeout(fn, ms) { const id = ++nextTimer; timers.set(id, { fn, ms }); return id; },
      clearTimeout(id) { timers.delete(id); },
    };
    function fetchMock(url, init) {
      requests.push({ url, init });
      if (options.chat && url.endsWith("/chat")) return Promise.resolve(options.chat());
      if (url.endsWith("/close")) return Promise.resolve({ ok: true, status: 204 });
      if (options.sessionPromise) return options.sessionPromise;
      return Promise.resolve({ ok: true, json: async () => state.session });
    }
    runInNewContext(widgetSource, {
      document: doc, window: win, navigator: { mediaDevices: { getUserMedia() {
        micRequests++; return options.micPromise || Promise.resolve(stream);
      }}}, fetch: fetchMock, RTCPeerConnection: Peer, MediaStream: class {}, Audio: Element, URL, Set, TextDecoder, console,
    }, { filename: "widget.js" });
    return { nodes, requests, peers, track, stream, timers, windowEvents,
      micRequests: () => micRequests, click: selector => nodes.get(selector).click(),
      timer(ms) {
        const found = [...timers].find(([, timer]) => timer.ms === ms);
        assert.ok(found, "Timer exists: " + ms); timers.delete(found[0]); found[1].fn();
      },
      messages: () => nodes.get(".lukas-msgs").children.map(node => node.textContent),
    };
  }
  // A slow follow-up suggestion from the previous turn must never block the
  // next message, add it to history twice, or replace the new turn's chips.
  const streams = [];
  const chat = browser({ chat() {
    const body = new ReadableStream({ start(controller) { streams.push(controller); } });
    return { ok: true, body };
  } });
  function submit(text) {
    chat.nodes.get(".lukas-in").value = text;
    chat.nodes.get(".lukas-form").events.get("submit")({ preventDefault() {} });
  }
  function sendEvent(index, payload) {
    streams[index].enqueue(new TextEncoder().encode("data: " + JSON.stringify(payload) + "\n\n"));
  }
  submit("Hallo"); await pump();
  sendEvent(0, { content: "Guten Tag" }); sendEvent(0, { answerComplete: true }); await pump();
  check(!chat.nodes.get(".lukas-send").disabled, "Answer unlocks before suggestion finishes");
  submit("Danke"); await pump();
  check(JSON.parse(chat.requests[1].init.body).messages.map(m => m.content).join("|") === "Hallo|Guten Tag|Danke", "Second request includes the completed answer once");
  sendEvent(0, { suggestion: "Old suggestion?" }); streams[0].close(); await pump();
  check(chat.nodes.get(".lukas-send").disabled && !chat.nodes.get(".lukas-suggest").children.length, "Old stream cannot unlock or replace chips for a newer turn");
  sendEvent(1, { content: "Gerne!" }); streams[1].close(); await pump();
  check(!chat.nodes.get(".lukas-send").disabled, "Legacy stream works without early completion");

  let page = browser(); page.click(".lukas-btn");
  check(page.requests.length === 0 && page.micRequests() === 0, "Panel opening creates no session or mic request");
  page.click(".lukas-mic"); check(page.micRequests() === 1, "Microphone requested during click");
  await pump();
  check(page.requests.length === 1 && page.requests[0].url.endsWith("/api/public/live-session"), "SDP through own server");
  const startRequest = page.requests[0];
  check(startRequest.init.headers["Accept-Language"] === "de", "Widget language header is explicit");
  check(Object.keys(JSON.parse(startRequest.init.body)).join() === "sdp" && !startRequest.init.headers.Authorization, "Browser sends no key/config");
  check(page.peers[0].remoteDescription.sdp === state.session.sdp, "Peer receives answer");
  const channel = page.peers[0].channel; channel.emit({ type: "session.started" });
  for (const event of [
    { type: "session.output_transcript.delta", event_id: "out-1", delta: "Guten ", start_ms: 0, end_ms: 100 },
    { type: "session.output_transcript.delta", event_id: "out-2", delta: "Tag", start_ms: 100, end_ms: 200 },
    { type: "session.output_transcript.delta", event_id: "out-2", delta: "Tag", start_ms: 100, end_ms: 200 },
    { type: "session.input_transcript.delta", event_id: "in-1", delta: "Hallo Lukas", start_ms: 300, end_ms: 500 },
    { type: "response.output_audio_transcript.done", transcript: "OLD_REALTIME_EVENT" },
  ]) channel.emit(event);
  check(page.messages().includes("Guten Tag") && !page.messages().includes("Guten TagTag"), "Transcript appended once");
  check(page.messages().includes("Hallo Lukas") && !page.messages().includes("OLD_REALTIME_EVENT"), "Live events only");
  check(page.track.enabled, "Microphone stays open while model speaks");
  page.click(".lukas-close");
  check(page.track.stops === 1 && page.peers[0].connectionState === "closed", "Panel close releases resources");
  check(channel.sent.some(event => event.type === "session.close"), "Started session receives Live close");
  check(page.requests.at(-1).url.endsWith("/live-public-1/close") && JSON.parse(page.requests.at(-1).init.body).closeToken === state.session.closeToken, "Close capability sent");
  page = browser(); page.click(".lukas-mic"); await pump(); page.timer(180000); await pump();
  check(page.track.stops === 1 && page.requests.at(-1).url.endsWith("/close"), "Three-minute browser limit");
  const permission = deferred(); page = browser({ micPromise: permission.promise });
  page.click(".lukas-mic"); page.click(".lukas-close"); permission.resolve(page.stream); await pump();
  check(page.track.stops === 1 && page.requests.length === 0 && page.peers.length === 0, "Late permission cannot reactivate");
  const negotiation = deferred(); page = browser({ sessionPromise: negotiation.promise });
  page.click(".lukas-mic"); await pump(); page.click(".lukas-close");
  negotiation.resolve({ ok: true, json: async () => state.session }); await pump();
  check(page.requests.length === 2 && page.requests.at(-1).url.endsWith("/close") && !page.peers[0].remoteDescription, "Late handshake closed remotely");
  page = browser(); page.click(".lukas-mic"); await pump(); page.windowEvents.get("pagehide")(); await pump();
  check(page.track.stops === 1 && page.requests.at(-1).init.keepalive === true, "Navigation releases resources");
  check(page.peers[0].channel.sent.length === 0, "No channel commands before session.started");
  page = browser(); page.click(".lukas-mic"); await pump();
  page.peers[0].connectionState = "failed"; page.peers[0].onconnectionstatechange(); await pump();
  check(page.track.stops === 1 && page.requests.at(-1).url.endsWith("/close"), "Failed WebRTC also closes remote session");
  console.log("OK — Public GPT Live: " + checks + " routing/privacy/browser checks.");
} finally { delete globalThis.__livePublicCheck; rmSync(dir, { recursive: true, force: true }); }
