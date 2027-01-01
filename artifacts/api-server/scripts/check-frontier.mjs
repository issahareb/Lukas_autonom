// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Frontier models for hard tasks: which models count (lib/lukas-core/src/model/frontier.ts), when a
 * task is hard enough to ask, and the question itself (src/lib/frontier-consent.ts). What matters:
 * a new version appears without a code change, nothing expensive runs without a click, a refusal
 * lets the normal model go on, and nobody is ever kept waiting for a page that cannot ask.
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

for (const name of Object.keys(process.env)) if (/^LUKAS_(MODEL|ROUTE|LOCAL)|_API_KEY$/.test(name)) delete process.env[name];
process.env.AI_INTEGRATIONS_OPENAI_API_KEY = process.env.ANTHROPIC_API_KEY = "test-not-a-key";
const dir = mkdtempSync(join(process.cwd(), ".frontier-check-"));
const entry = join(dir, "entry.ts"), core = "../../../lib/lukas-core/src/model/";
writeFileSync(entry, `export * from "${core}frontier";
export * from "${core}escalation";
export { withChatCancellation, stopConversationWork, stopWishes } from "../src/lib/chat-work-state";
export { readEnvelope, INSTANCE_ID } from "../src/lib/instance-bus";
export { FrontierTurn, decideFrontier, openFrontierCard, FRONTIER_WAIT_MS, VIDEO_WAIT_MS } from "../src/lib/frontier-consent";`);
let m;
try {
  await build({ entryPoints: [entry], outfile: join(dir, "b.mjs"), bundle: true, format: "esm", platform: "node", logLevel: "silent", packages: "external",
    plugins: [{ name: "logger", setup(b) {
      b.onResolve({ filter: /(^|\/)logger(\.ts)?$/ }, () => ({ path: "logger", namespace: "stub" }));
      b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export const logger = { info() {}, warn() {}, error() {} };" }));
    } }] });
  m = await import(pathToFileURL(join(dir, "b.mjs")));
} finally { rmSync(dir, { recursive: true, force: true }); }

// --- Which models count ---
const openai = (...ids) => ({ id: "openai", verbunden: true, modelle: ids.map(id => ({ id, name: id })) });
const claude = (...rows) => ({ id: "anthropic", verbunden: true, modelle: rows.map(([id, name]) => ({ id, name })) });
const today = [
  openai("gpt-6.2-astra", "gpt-6.3-astra", "gpt-6.4-astra-preview", "gpt-6.3-astra-2026-12-01", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-realtime-astra"),
  claude(["claude-opus-5-5", "Claude Opus 5.5"], ["claude-opus-5-6", "Claude Opus 5.6"], ["claude-fable-5-2", "Claude Fable 5.2"], ["claude-sonnet-5-6", "Claude Sonnet 5.6"]),
];
const names = catalog => m.frontierModels(catalog).map(x => x.name);
assert.deepEqual(names(today), ["GPT-6.3 Astra", "Claude Fable 5.2", "Claude Opus 5.6"], "newest stable model of every family");
const later = [today[0], claude(["claude-opus-5-6", "Claude Opus 5.6"], ["claude-opus-5-7", "Claude Opus 5.7"], ["claude-fable-5-2", "Claude Fable 5.2"])];
assert.deepEqual(names(later), ["GPT-6.3 Astra", "Claude Fable 5.2", "Claude Opus 5.7"], "Opus 5.7 replaces Opus 5.6 without a code change");
assert.deepEqual(names([{ ...today[0], verbunden: false }]), [], "a provider that is not connected offers nothing");
const router = { id: "local", verbunden: true, modelle: [{ id: "anthropic/claude-opus-5.7", name: "Anthropic: Claude Opus 5.7" }, { id: "x/astra-base", name: "Astra Base", ohneWerkzeuge: true }] };
assert.deepEqual(names([today[1], router]), ["Claude Fable 5.2", "Claude Opus 5.6"], "the direct connection wins over the same family at OpenRouter");
assert.deepEqual(names([router]), ["Claude Opus 5.7"], "without tools a model cannot take over");
assert.deepEqual(names([{ id: "google", verbunden: true, modelle: [{ id: "gemini-3.1-pro", name: "Gemini 3.1 Pro" }, { id: "gemini-3.1-flash" }] }]), ["Gemini 3.1 Pro"], "a provider without a known family offers its strongest model");
assert.equal(m.modelName("claude-opus-5-6"), "Claude Opus 5.6");
assert.equal(m.modelName("gpt-6.1-terra-2026-10-01"), "GPT-6.1 Terra");

// --- What a person can choose from ---
m.setFrontierModels(m.frontierModels(today));
const terra = { provider: "openai", model: "gpt-6.1-terra", profile: "general", reason: "test" };
const options = m.frontierOptions(terra, "chat");
assert.deepEqual(options.map(o => o.name), ["GPT-6.3 Astra", "Claude Fable 5.2", "Claude Opus 5.6"]);
assert.ok(options.every(o => !("factor" in o)), "no price comparison on the card");
const sonnet = { ...terra, provider: "anthropic", model: "claude-sonnet-5-6" };
assert.equal(m.frontierOptions(sonnet, "chat")[0].provider, "anthropic", "the provider already in use comes first");
assert.deepEqual(m.frontierOptions({ ...terra, model: "gpt-6.3-astra" }, "chat"), [], "a frontier model is already at work");
process.env.LUKAS_ROUTE_POLICY = JSON.stringify({ chat: ["openai:gpt-6.1-terra", "anthropic:claude-opus-5-6"] });
assert.deepEqual(m.frontierOptions(terra, "chat").map(o => o.name), ["Claude Opus 5.6"], "the operator's data rules still decide");
delete process.env.LUKAS_ROUTE_POLICY;
const video = { opus: [5, 6], astra: [6, 3] };
assert.deepEqual(m.frontierOptions(terra, "chat", video).map(o => o.name), ["GPT-6.3 Astra", "Claude Opus 5.6"], "a job can name families and a minimum version");
assert.deepEqual(m.frontierOptions(terra, "chat", { opus: [5, 7] }), [], "an older version is not enough");

// Even a long form is normal progress. A denied or uncertain action is not
// evidence of a reasoning failure. Count rounds, not sibling calls.
{
  const progress = new m.BrowserProgress(), steps = new m.ModelSteps();
  const larger = { ...terra, model: "gpt-6.2-sol" };
  const next = () => steps.next(stuck => stuck ? larger : terra, progress.difficulty());
  for (let i=0; i<30; i++) {
    progress.tools(1, 0, false);
    assert.equal(next().route, terra);
  }
  progress.continued();
  assert.equal(next().route, terra);
  progress.tools(1, 0, true);
  progress.continued(); progress.continued();
  assert.equal(next().route, terra);
  progress.tools(2, 2, true);
  assert.equal(next().route, terra);
  progress.tools(2, 1, true);
  assert.equal(next().route, terra);
  progress.tools(1, 1, true);
  assert.equal(next().route, terra);
  progress.tools(1, 1, true);
  const raised = next();
  assert.equal(raised.route, larger);
  assert.equal(m.escalationCause(raised.difficulty), null);
  progress.tools(1, 1, true);
  assert.equal(m.escalationCause(next().difficulty), null);
  progress.tools(1, 1, true);
  assert.equal(m.escalationCause(next().difficulty), "fehlrunden");
  progress.tools(1, 0, false);
  assert.equal(m.escalationCause(next().difficulty), null);
  progress.continued();
  assert.equal(m.escalationCause(next().difficulty), null);
  progress.continued();
  assert.equal(m.escalationCause(next().difficulty), "unfertig");
}

// --- The question ---
let conversation = 100;
function turn(more = {}) {
  const sent = [], notes = [], id = more.conversationId ?? ++conversation;
  const t = new m.FrontierTurn({
    conversationId: id, task: "Baue die App", continuation: false, canShow: true, present: () => true,
    waitFor: (run, ms) => m.withChatCancellation(id, run, more.wait ?? ms), send: payload => sent.push(payload.frontier), note: (kind, model) => notes.push([kind, model]), ...more,
  });
  return { id, sent, notes, t };
}
const tick = () => new Promise(done => setTimeout(done, 5));
const hard = { schwer: true };
assert.equal(m.FRONTIER_WAIT_MS, 120_000);

let a = turn();
assert.equal(await a.t.route(terra, {}), null);
assert.equal(a.sent.length, 0, "an ordinary task never shows a card");
let waiting = a.t.route(terra, hard);
await tick();
let card = m.openFrontierCard(a.id);
assert.deepEqual([card.status, card.grund, card.bisher, a.sent.length], ["offen", "schwer", "GPT-6.1 Terra", 1]);
assert.equal(m.decideFrontier(a.id, "00000000-0000-4000-8000-000000000000", true), "gone", "only the shown card counts");
assert.equal(m.decideFrontier(a.id + 1, card.id, true), "gone", "and only in its own conversation");
assert.equal(m.decideFrontier(a.id, card.id, true, "openai:gpt-9-ultra"), "model", "no model that was not on the card");
assert.equal(m.decideFrontier(a.id, card.id, true, "anthropic:claude-opus-5-6"), "ok");
let route = await waiting;
assert.deepEqual([route.provider, route.model, route.profile], ["anthropic", "claude-opus-5-6", "general"]);
assert.equal(m.decideFrontier(a.id, card.id, false), "gone", "one click, one decision");
assert.equal((await a.t.route({ ...terra, profile: "code" }, {})).model, "claude-opus-5-6", "it stays for the rest of the task");
assert.deepEqual(a.notes, [["allowed", "Claude Opus 5.6"]]);
assert.equal(a.sent.at(-1).status, "erlaubt");
assert.equal(m.modelSwitchLog()[0].nach, "anthropic:claude-opus-5-6", "the switch is on record");
a.t.end();
assert.equal(m.openFrontierCard(a.id), null);
assert.equal((await turn({ conversationId: a.id, continuation: true }).t.route(terra, {})).model, "claude-opus-5-6", "\"continue\" keeps the decision");
assert.equal(await turn({ conversationId: a.id, task: "Etwas anderes" }).t.route(terra, {}), null, "a new task starts with the normal model");

// Declined: the normal model goes on. If it gets stuck, one more question, never a third.
a = turn();
waiting = a.t.route(terra, hard); await tick();
assert.equal(m.decideFrontier(a.id, m.openFrontierCard(a.id).id, false), "ok");
assert.equal(await waiting, null);
assert.equal(await a.t.route(terra, hard), null);
assert.deepEqual([a.sent.length, a.notes], [2, [["declined", "GPT-6.1 Terra"]]]);
waiting = a.t.route(terra, { ...hard, fehlrunden: 2 }); await tick();
assert.equal(m.openFrontierCard(a.id).grund, "fehlrunden");
m.decideFrontier(a.id, m.openFrontierCard(a.id).id, false);
assert.equal(await waiting, null);
assert.equal(await a.t.route(terra, { ...hard, runde: 40 }), null);
assert.equal(a.sent.length, 4, "never a third card");
a.t.end();

// Nobody clicks: the normal model starts, a later click still counts.
a = turn({ wait: 20 });
assert.equal(await a.t.route(terra, hard), null);
card = m.openFrontierCard(a.id);
assert.equal(card.status, "weiter");
assert.equal(await a.t.route(terra, { fehlrunden: 3 }), null, "no second card while one is open");
assert.equal(m.decideFrontier(a.id, card.id, true), "ok");
assert.equal((await a.t.route(terra, {})).model, "gpt-6.3-astra", "without a choice the recommended model");
a.t.end();

// Nobody there, or a client without the card: no waiting at all.
a = turn({ present: () => false, waitFor: () => assert.fail("must not wait") });
assert.equal(await a.t.route(terra, hard), null);
assert.equal(a.sent[0].status, "weiter");
a.t.end();
a = turn({ canShow: false, waitFor: () => assert.fail("must not wait") });
assert.equal(await a.t.route(terra, hard), null);
assert.equal(a.sent.length, 0);

// Stop button while the card is open.
a = turn();
waiting = a.t.route(terra, hard); await tick();
m.stopConversationWork(a.id);
assert.equal(await waiting, null);
m.stopWishes.delete(a.id);
a.t.end();

// A motion video needs one of two families. Without a click there is no model for it.
assert.equal(m.VIDEO_WAIT_MS, 600_000);
a = turn();
waiting = a.t.video(terra, "video"); await tick();
card = m.openFrontierCard(a.id);
assert.deepEqual([card.grund, card.modelle.map(o => o.name)], ["video", ["GPT-6.3 Astra", "Claude Opus 5.6"]]);
m.decideFrontier(a.id, card.id, true, "anthropic:claude-opus-5-6");
assert.equal((await waiting).model, "claude-opus-5-6");
assert.equal((await a.t.video(terra, "video")).model, "claude-opus-5-6", "one yes holds for this task");
assert.equal(a.sent.length, 2);
a.t.end();
a = turn();
waiting = a.t.video(terra, "video"); await tick();
m.decideFrontier(a.id, m.openFrontierCard(a.id).id, false);
assert.equal(await waiting, null, "declined: no video model, and no other one instead");
a.t.end();
a = turn({ wait: 20 });
assert.equal(await a.t.video(terra, "video"), null, "nobody answered");
a.t.end();
a = turn({ present: () => false, waitFor: () => assert.fail("must not wait") });
assert.equal(await a.t.video(terra, "video"), null, "nobody there who could agree");
assert.equal(a.sent.length, 0);
assert.equal((await a.t.video({ ...terra, model: "gpt-6.3-astra" }, "video")).model, "gpt-6.3-astra", "a matching model at work needs no card");
process.env.LUKAS_ROUTE_POLICY = JSON.stringify({ chat: ["openai:gpt-6.1-terra"] });
assert.equal(await a.t.video(terra, "video"), undefined, "neither family is available");
delete process.env.LUKAS_ROUTE_POLICY;
a.t.end();

// The setting.
m.setEscalationMode("aus");
a = turn();
assert.equal(await a.t.route(terra, { ...hard, fehlrunden: 5 }), null);
assert.equal(a.sent.length, 0, "off: no card, no switch");
m.setPremiumCandidates(m.premiumCandidates(today));
m.setEscalationMode("automatisch");
assert.equal((await a.t.route(terra, hard)).model, "gpt-6.3-astra", "automatic: no card");
assert.deepEqual([a.sent.length, a.notes], [0, [["switched", "GPT-6.3 Astra"]]]);
assert.equal((await turn().t.video(terra, "video")).model, "gpt-6.3-astra");
m.setEscalationMode("fragen");

// A click can arrive on another instance. Only well-formed messages pass.
const id = "11111111-1111-4111-8111-111111111111", envelope = { art: "frontier", conversationId: 7, id, erlauben: true, modell: "openai:gpt-6.3-astra", von: "x" };
assert.deepEqual(m.readEnvelope(JSON.stringify(envelope)), envelope);
for (const bad of [{ id: "x" }, { erlauben: "ja" }, { conversationId: 0 }, { modell: 5 }]) assert.equal(m.readEnvelope(JSON.stringify({ ...envelope, ...bad })), null);
console.log("OK — Frontier models: newest versions, one clear question, no switch without a click");
