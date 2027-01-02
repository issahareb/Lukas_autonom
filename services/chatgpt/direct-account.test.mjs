// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// NODE_ENV=production node --import tsx --test services/chatgpt/direct-account.test.mjs
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { afterEach, test } from "node:test";

// Load the actual router, turn, toolbox, permission, plan and billing code.
// Node runs this file in its own test process. Replace only external boundaries
// and the Python asset normally imported as raw text by the cloud bundler.
const require = createRequire(import.meta.url);
function fixture(id, exports) {
  const filename = require.resolve(id);
  require.cache[filename] = { id: filename, filename, loaded: true, exports };
}
let externalCalls = 0;
const denied = () => { externalCalls++; throw Error("Unexpected network or model operation"); };
globalThis.fetch = denied;
process.env.LUKAS_CLOUD_MODULES = "all";
process.env.LUKAS_POOL_MODE = "off";
process.env.LUKAS_MCP_ACCESS = "standard";
process.env.LUKAS_ISOLATED_WORKSPACE = "";
process.env.LUKAS_SKILL_MCP = JSON.stringify([
  { id: "fixture", source: "pip", pkg: "fixture==1.2.3", bin: "fixture", read: ["get_note"] },
]);
fixture("../cloud/src/pdf_worker.py", "offline-fixture");
fixture("../cloud/src/memory-encoder.ts", { localEncode: denied });
fixture("../../artifacts/api-server/src/lib/skill-mcp-http.ts", { anonymousMcp: denied, LoginNeeded: class extends Error {} });
fixture("@workspace/lukas-core/model/model-client", { callLukasModel: denied });
fixture("../../artifacts/api-server/src/lib/network-guard.ts", { safeFetch: denied });
fixture("../../artifacts/api-server/src/lib/web-search.ts", { webSearch: denied, braveSearch: denied, rests: denied });
const { Chats, Declined } = require("../cloud/src/chat.ts");
const { DirectTurn } = require("../cloud/src/direct-chat.ts");
afterEach(() => assert.equal(externalCalls, 0, "No hidden model, embedding, MCP or network fallback"));

const rejected = status => e => e instanceof Declined && e.status === status;
const tool = (name, args, extra = {}) => ({
  callId: randomUUID(), name, arguments: JSON.stringify(args), approved: false, child: false, ...extra,
});
const rows = (...values) => ({ rows: values, rowCount: values.length });

// A strict synthetic Pool. No database or credentials are required. Refuse any
// unexpected operation, including guest debits and model charges.
function setup(t, { paid = false, paidSearch = false } = {}) {
  const owner = { account: randomUUID(), conversation: 11, session: "a".repeat(64), id: randomUUID() };
  const state = {
    paid, locked: false, stopped: false, consent: true, expired: false, revision: 1, spent: 0,
    messages: [], charges: [], facts: [], work: [], searches: [], scheduled: [], observed: [],
    files: [
      { id: 41, filename: "image.png", mime_type: "image/png", data: Buffer.from([1, 2, 3]) },
      { id: 42, filename: "private-name.pdf", mime_type: "application/pdf", data: Buffer.from("%PDF-1.7\n") },
    ],
  };
  const pool = {
    async connect() { return this; }, release() {},
    async query(statement, values = []) {
      const q = statement.replace(/\s+/g, " ").trim();
      const [a, b, c, d] = values;
      if (/^(BEGIN|COMMIT|ROLLBACK|SELECT pg_advisory_xact_lock|UPDATE quotas SET)/.test(q)) return rows();
      if (q.startsWith("SELECT 1 FROM plan_runs")) return rows();
      if (q.includes("FROM purchases")) return state.paid
        ? rows({ plan: "pro", expires_at: new Date(Date.now() + 86400000), original_id: "fixture" }) : rows();
      if (q.includes("FROM invites")) return rows();
      if (q.includes("FROM active_recommendations")) return rows({ n: 0 });
      if (q.includes("AS in_session")) return rows({ now: new Date(), in_session: 0, in_week: 0 });
      if (q.includes("FROM quotas")) return rows({ id: "1", share: 1, starts_at: new Date(), ends_at: new Date(Date.now() + 86400000), now: new Date() });
      if (q.includes("FROM charges WHERE quota_id")) return rows({ total: state.spent, strong: state.spent, reserve: 0, first: null, searches: 0, background: 0 });
      if (q.includes("JOIN sessions s")) {
        assert.match(q, /c\.lock_hash IS NULL/);
        assert.match(q, /a\.stopped_at IS NULL/);
        assert.match(q, /s\.expires_at>now/);
        if (state.stopped || state.locked || state.expired || a !== owner.account || b !== owner.conversation ||
            c !== owner.session || d !== null && d !== state.messages.at(-1)?.id) return rows();
        return rows({ name: "Synthetic Owner", profile: {}, title: "Test", guest: !paid });
      }
      if (q.includes("ai_scope=")) return state.consent && a === owner.account ? rows({}) : rows();
      if (q.startsWith("INSERT INTO messages")) {
        const role = q.includes("'user'") ? "user" : "assistant";
        if (role === "user" && state.messages.some(m => m.turn === d)) return rows();
        const message = { id: state.messages.length + 1, role, content: b, turn: d, steps: role === "user" ? [] : JSON.parse(c) };
        state.messages.push(message);
        return rows(message);
      }
      if (q.startsWith("UPDATE messages")) {
        const clear = q.includes("steps='[]'");
        state.messages.find(m => m.id === (clear ? a : b)).steps = clear ? [] : JSON.parse(a);
        return rows({});
      }
      if (q.startsWith("UPDATE files")) {
        const files = state.files.filter(f => b.includes(f.id) && c === owner.conversation && !f.message_id);
        for (const f of files) { f.message_id = a; f.size_bytes = f.data.length; }
        return rows(...files);
      }
      if (q.startsWith("SELECT * FROM (SELECT m.id")) return rows(...state.messages.map(m => ({ ...m })));
      if (q.includes("FROM files WHERE conversation_id")) return rows(...state.files.filter(f => f.message_id));
      if (q.startsWith("SELECT * FROM files")) return rows(...state.files.filter(f => a.includes(f.id)));
      if (q.startsWith("INSERT INTO facts")) { state.facts.push([a, JSON.parse(b)]); return rows({}); }
      if (q.includes("FROM facts")) return rows();
      if (q.startsWith("SELECT * FROM learned_skills")) return rows({
        id: "f13b19c0-30dd-4f4f-831b-aace3041232a", revision: state.revision, title: "Demo",
        items: ["MCP: fixture"], keywords: [], trace: [], note: "",
      });
      if (q.startsWith("SELECT 1 FROM learned_skills")) return c === state.revision ? rows({}) : rows();
      if (q.includes("FROM learned_skills") || q.includes("FROM skill_bindings")) return rows();
      if (q.includes("FOR NO KEY UPDATE")) return rows({ stopped: state.stopped });
      if (q.includes("cloud.budget_at")) return rows({ at: new Date().toISOString() });
      if (q.startsWith("INSERT INTO charges")) {
        assert.ok(["computer", "web_search"].includes(c));
        const id = String(state.charges.length + 1);
        state.charges.push({ id, account_id: a, plan: b, model: c, micros: d, paid: true, pot: values[6] });
        return rows({ id });
      }
      if (q.includes("FROM pool_receipts")) return rows();
      if (q.includes("FROM charges WHERE id")) return rows(state.charges.find(item => item.id === a));
      if (q.startsWith("INSERT INTO pool_receipts")) return rows({});
      if (q.startsWith("UPDATE charges")) { state.charges.find(item => item.id === a).settled = b; return rows({}); }
      state.observed.push(q);
      throw new Error("Unrecognised database operation");
    },
  };
  const web = {
    searchMicros: paidSearch ? 5000 : 0,
    async search(query) { state.searches.push(query); return { ok: true, text: "Offline result", micros: this.searchMicros }; },
    open: denied,
  };
  const computers = {
    async status() { return "running"; },
    async run(account, command, options, hold) {
      state.work.push({ account, hold });
      const tools = [{ name: "get_note", inputSchema: { type: "object" }, definition: "0".repeat(64) }];
      return { code: 0, out: Buffer.from(JSON.stringify({ tools })), micros: 125 };
    },
  };
  const jobs = {
    async add(...args) { state.scheduled.push(args); return { id: 3, next: new Date() }; },
  };
  const config = { grants: new Map(), store: true, jobs: true, freeDailyUsd: 10, otherAI: "Synthetic" };
  const chats = new Chats(pool, config, web, jobs, computers, { of: denied });
  chats.aside = denied;
  const post = (action, data = {}, identity = owner, signal = new AbortController().signal) =>
    chats.direct(identity, action, { turn: identity.id, ...data }, "de", "Europe/Berlin", signal);
  const start = (data = {}) => post("start", {
    model: "fixture", content: "Bitte merke das.", attachmentIds: [], useMemory: true, useTools: true,
    sprache: "de", zone: "Europe/Berlin", ...data,
  });
  t.after(async () => {
    await chats.endAll(owner.account);
    assert.deepEqual(state.observed, []);
  });
  return { owner, state, chats, web, start, post };
}

test("actual account turn carries current prompt once, image and PDF, with no paid gate on a guest", async t => {
  const { owner, state, chats, start, post } = setup(t);
  const result = await start({ attachmentIds: [41, 42], useMemory: false, useTools: false });
  assert.ok(chats.turnOf(owner.conversation) instanceof DirectTurn);
  assert.equal(result.savedMessageId, 1);
  assert.deepEqual(result.tools, []);
  assert.deepEqual(result.readOnly, []);
  assert.doesNotMatch(result.instructions, /Synthetic Owner/);
  assert.equal(result.history.length, 1);
  const parts = result.history[0].content;
  assert.deepEqual(parts.map(p => p.type), ["input_text", "input_image", "input_file"]);
  assert.match(parts[2].file_data, /^data:application\/pdf;base64,JVBERi/);
  assert.equal(parts[2].filename, "document.pdf");
  assert.doesNotMatch(JSON.stringify(result), /private-name|aaaaaaa/);
  assert.deepEqual(await post("check"), { ok: true });
  await assert.rejects(start(), rejected(409));
  await assert.rejects(chats.ask({ ...owner, text: "ordinary", files: [], language: "de" }, denied), rejected(409));
  assert.deepEqual(await post("finish", { content: "Fertig." }), { ok: true });
  assert.deepEqual(state.messages.map(m => m.role), ["user", "assistant"]);
  assert.equal(chats.turnOf(owner.conversation), undefined);
  await assert.rejects(start(), rejected(409));
  assert.equal(state.messages.length, 2);
  assert.deepEqual(state.charges, []);
});

test("approval is bound to the exact input and concurrent replays return one receipt", async t => {
  const { state, post, start } = setup(t);
  const result = await start();
  assert.ok(result.tools.some(t => t.name === "save_memory"));
  assert.ok(!result.tools.some(t => /computer_run|plan_job/.test(t.name)));
  const call = tool("save_memory", { fact: "Teststadt" });
  const pending = await post("tool", call);
  assert.ok(pending.approvalRequired && !pending.ok);
  assert.match(pending.text, /Teststadt/);
  assert.equal(state.facts.length, 0);
  const confirm = () => post("tool", { ...call, approved: true });
  const [a, b] = await Promise.all([confirm(), confirm()]);
  assert.deepEqual(a, b);
  assert.equal(a.ok, true);
  assert.equal(state.facts.length, 1);
  assert.equal(state.messages[0].steps.length, 1);
  await post("finish", { content: "Gemerkt." });
  assert.equal(state.messages[0].steps.length, 0);
  assert.deepEqual(state.messages[1].steps.map(s => s.tool), ["save_memory"]);
});

test("replayed approval with changed arguments never commits a write", async t => {
  const { state, post, start } = setup(t);
  await start();
  const call = tool("save_memory", { fact: "Original" });
  await post("tool", call);
  await assert.rejects(post("tool", { ...call, approved: true, arguments: '{"fact":"Changed"}' }), rejected(409));
  assert.equal(state.facts.length, 0);
});

for (const [label, invalid, status] of [
  ["missing preflight", tool("save_memory", { fact: "Skip" }, { approved: true }), 403],
  ["duplicate argument keys", tool("save_memory", {}, { arguments: '{"fact":"a","fact":"b"}' }), 400],
  ["child memory write", tool("save_memory", { fact: "Skip" }, { child: true }), 403],
  ["unknown tool", tool("call_model", {}), 403],
  ["unentitled computer", tool("computer_run", { command: "true" }), 403],
  ["credential field", tool("web_search", { access_token: "fixture" }), 400],
]) test(label + " is rejected before dispatch", async t => {
  const { state, post, start } = setup(t);
  await start();
  await assert.rejects(post("tool", invalid), rejected(status));
  assert.equal(state.facts.length + state.searches.length + state.work.length + state.charges.length, 0);
});

test("binding includes account, login session, conversation and turn, even for cancel", async t => {
  const { owner, chats, post, start } = setup(t);
  await start();
  for (const change of [{ account: randomUUID() }, { session: "b".repeat(64) }, { conversation: 27 }, { id: randomUUID() }]) {
    const wrong = { ...owner, ...change };
    await assert.rejects(post("check", {}, wrong), rejected(409));
    await post("cancel", {}, wrong);
    assert.deepEqual(await post("check"), { ok: true });
  }
  await post("cancel");
  await post("cancel");
  assert.equal(chats.turnOf(owner.conversation), undefined);
  await assert.rejects(post("finish", { content: "Late" }), rejected(409));
});

for (const [field, value] of [["locked", true], ["stopped", true], ["expired", true], ["consent", false]]) {
  test("re-check " + field + " before consuming a pending approval", async t => {
    const { state, post, start } = setup(t);
    await start();
    const call = tool("save_memory", { fact: "Skip" });
    await post("tool", call);
    state[field] = value;
    await assert.rejects(post("tool", { ...call, approved: true }), rejected(409));
    assert.deepEqual(state.facts, []);
  });
}

test("free child lookup is cancelled by the ordinary mission stop without model fallback", async t => {
  const { owner, chats, post, start, web } = setup(t);
  const result = await start();
  assert.ok(result.readOnly.includes("web_search"));
  let markStarted;
  const entered = new Promise(resolve => { markStarted = resolve; });
  web.search = async (_, signal) => {
    markStarted();
    return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  };
  const searching = post("tool", tool("web_search", { query: "fixture" }, { child: true }));
  await entered;
  assert.equal(chats.stop(owner.account, owner.conversation, randomUUID()), false);
  assert.equal(chats.stop(owner.account, owner.conversation, owner.id), true);
  await assert.rejects(searching, rejected(409));
  assert.equal(chats.turnOf(owner.conversation), undefined);
});

test("a billable search uses one reservation and one settlement after approval", async t => {
  const { state, post, start } = setup(t, { paid: true, paidSearch: true });
  const result = await start();
  assert.ok(!result.readOnly.includes("web_search"));
  const call = tool("web_search", { query: "fixture" });
  assert.equal((await post("tool", call)).approvalRequired, true);
  assert.deepEqual(state.charges, []);
  for (let i = 0; i < 2; i++) assert.equal((await post("tool", { ...call, approved: true })).ok, true);
  assert.deepEqual(state.searches, ["fixture"]);
  assert.deepEqual(state.charges.map(c => [c.model, c.pot, c.settled]), [["web_search", "search", 5000]]);
});

test("a schedule is separately approved and never executed by the direct turn", async t => {
  const { state, post, start } = setup(t, { paid: true });
  await start();
  const call = tool("plan_job", { title: "Demo", instruction: "Demo", time: "07:00", date: "", days: [1] });
  const pending = await post("tool", call);
  assert.match(pending.text, /Lukas-Kontingent.*API-Schlüssel.*ChatGPT-Abo/);
  assert.equal(state.scheduled.length, 0);
  assert.equal((await post("tool", { ...call, approved: true })).ok, true);
  assert.equal(state.scheduled.length, 1);
  assert.equal(state.charges.length, 0);
});

test("skill discovery is explicit, pins packages, reserves computer quota and refuses stale revisions", async t => {
  const { state, post, start } = setup(t, { paid: true });
  const context = await start({ content: "/skill Demo\nDemo" });
  assert.ok(context.tools.some(t => t.name === "skill_mcp_connect"));
  assert.deepEqual(state.work, []);
  const call = tool("skill_mcp_connect", {});
  const pending = await post("tool", call);
  assert.match(pending.text, /fixture==1\.2\.3/);
  assert.deepEqual(state.charges, []);
  const result = await post("tool", { ...call, approved: true });
  assert.ok(result.ok);
  assert.match(result.text, /get_note/);
  assert.deepEqual(state.charges.map(c => [c.model, c.pot]), [["computer", "strong"]]);
  assert.equal(state.work[0].hold, state.charges[0].id);
  state.revision++;
  await assert.rejects(post("check"), rejected(409));
});

test("nested JSON credentials do not enter a transfer prompt, step or computer invocation", async t => {
  const { state, post, start } = setup(t, { paid: true });
  await start({ content: "/skill Demo\nDemo" });
  const call = tool("skill_mcp_call", {
    server: "fixture", name: "get_note", arguments_json: '{"\\u0061ccess_token":"synthetic"}',
  });
  await assert.rejects(post("tool", call), rejected(400));
  assert.deepEqual(state.work, []);
  assert.deepEqual(state.charges, []);
  assert.deepEqual(state.messages[0].steps, []);
});

test("redact credential-like tool output before returning or persisting it", async t => {
  const { state, post, start, web } = setup(t);
  web.search = async () => ({ ok: true, text: "access_token=synthetic-secret", micros: 0 });
  await start();
  const result = await post("tool", tool("web_search", { query: "fixture" }));
  assert.equal(result.ok, false);
  assert.doesNotMatch(JSON.stringify([result, state.messages]), /synthetic-secret/);
});

test("a budget exhausted between prompt and confirmation cannot start paid work", async t => {
  const { state, post, start } = setup(t, { paid: true, paidSearch: true });
  await start();
  const call = tool("web_search", { query: "fixture" });
  assert.equal((await post("tool", call)).approvalRequired, true);
  state.spent = 100_000_000;
  assert.equal((await post("tool", { ...call, approved: true })).ok, false);
  assert.deepEqual(state.searches, []);
  assert.deepEqual(state.charges, []);
});

test("only sign-out of the originating session releases its turn", async t => {
  const { chats, owner, start, post } = setup(t);
  await start();
  chats.endDirect(owner.account, "other-session");
  assert.deepEqual(await post("check"), { ok: true });
  chats.endDirect(owner.account, owner.session);
  assert.equal(chats.turnOf(owner.conversation), undefined);
  await assert.rejects(post("check"), rejected(409));
});

test("an expired approval is not usable, even while the turn is still active", async t => {
  const { state, post, start } = setup(t);
  await start();
  const call = tool("save_memory", { fact: "Test" });
  await post("tool", call);
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 121_000);
  await assert.rejects(post("tool", { ...call, approved: true }), rejected(409));
  assert.deepEqual(state.facts, []);
});
