// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Synthetic Personal sessions only. No database, provider or local credentials.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setImmediate as tick } from "node:timers/promises";
import { test } from "node:test";
import { personalPlanSession } from "../../artifacts/api-server/src/personal-plan.ts";
import { GrantError } from "../../artifacts/api-server/src/lib/plan-oauth.ts";
import { personalPlan } from "../../lib/lukas-core/src/model/plan-scope.ts";
import { beginPersonalTurn, runningTurns, stopConversationWork } from "../../artifacts/api-server/src/lib/chat-work-state.ts";

function latch() {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  return { wait, release };
}
const refused = reason => error => error.reason === reason;

async function fixture(conversation, changes = {}) {
  const session = randomUUID(), model = "fixture-agent";
  const grant = { models: [model], session, account: "fixture", closed: false,
    close: async () => true, access: async () => assert.fail("unexpected model access") };
  const api = personalPlanSession({
    login: { connect: async () => grant, cancel() {} }, allowed: async () => true,
    paused: () => false, conversation, transport: async () => assert.fail("unexpected network"),
    turn: async () => assert.fail("unexpected isolated fallback"), ...changes,
  });
  const connected = await api("exchange", {});
  assert.equal(connected.sameChat, true);
  const body = { id: randomUUID(), model, session, previous: null, prompt: "Vergleiche das.",
    conversation: 31, attachmentIds: [9, 2], background: true };
  return { api, body, submit: fields => api("submit", { ...body, ...fields }) };
}

test("paired admission publishes only a committed question and completes without polling", async () => {
  const opening = latch(), commit = latch(), reply = latch(), saved = latch();
  let runs = 0, closed;
  const { api, body, submit } = await fixture(async (chat, options) => {
    runs++;
    assert.equal(chat.conversation, 31);
    assert.deepEqual(chat.attachmentIds, [9, 2]);
    assert.equal(options.progressKey, undefined);
    assert.equal(options.userText, "Vergleiche das.");
    closed = personalPlan().signal;
    opening.release();
    await commit.wait;
    chat.accepted(42);
    await reply.wait;
    await personalPlan().check();
    chat.validate("Fertig.");
    saved.release();
    return "Fertig.";
  });
  const submitting = submit();
  await opening.wait;
  assert.equal((await api("status", {})).job, undefined);
  await assert.rejects(submit(), refused("conflict"));
  commit.release();
  const { job } = await submitting;
  assert.equal(job.conversation, 31);
  assert.equal(job.savedMessageId, 42);
  assert.equal(job.state, "running");
  assert.equal(personalPlan(), undefined);
  reply.release();
  await saved.wait;
  await tick();
  const complete = await api("status", {});
  assert.equal(complete.job.state, "done");
  assert.equal(complete.job.text, "Fertig.");
  assert.equal(closed.aborted, true);
  await assert.rejects(submit({ previous: body.id }), refused("conflict"));
  assert.equal(runs, 1);
});

test("invalid binding, busy conversation and disabled use never reach a fallback", async () => {
  let calls = 0;
  const { api, submit } = await fixture(async () => { calls++; throw new GrantError("conflict"); });
  for (const fields of [{ conversation: undefined }, { conversation: "31" }, { conversation: 0 },
    { attachmentIds: [1, 1] }, { attachmentIds: [0] }, { attachmentIds: ["2"] },
    { attachmentIds: Array.from({ length: 26 }, (_, i) => i + 1) }, { image: "inline" }, { approval: 1 }])
    await assert.rejects(submit(fields), refused("invalid"));
  await assert.rejects(submit({ background: false }), refused("policy"));
  await assert.rejects(submit({ session: randomUUID() }), refused("conflict"));
  assert.equal(calls, 0);
  await assert.rejects(submit(), refused("conflict"));
  assert.equal(calls, 1);
  assert.equal((await api("status", {})).job, undefined);
  const blocked = await fixture(async () => assert.fail("forbidden"), { allowed: async () => false });
  await assert.rejects(blocked.submit(), refused("policy"));
});

test("explicit stop prevents a late answer from being saved", async () => {
  const reply = latch();
  let writes = 0;
  const { api, submit, body } = await fixture(async chat => {
    chat.accepted(43);
    await reply.wait;
    chat.validate("Zu spät");
    writes++;
    return "Zu spät";
  });
  await submit();
  await api("cancel", { id: body.id });
  reply.release();
  await tick();
  assert.equal(writes, 0);
  assert.equal((await api("status", {})).job.state, "cancelled");
});

test("dashboard work state distinguishes an old stop, the current stop and a stop before admission", () => {
  const id = 7213, turn = randomUUID(), future = randomUUID();
  let stops = 0;
  const release = beginPersonalTurn(id, turn, () => stops++);
  assert.equal(runningTurns.has(id), true);
  assert.equal(beginPersonalTurn(id, randomUUID(), () => {}), undefined);
  stopConversationWork(id, future);
  assert.equal(stops, 0);
  stopConversationWork(id, turn);
  assert.equal(stops, 1);
  release();
  assert.equal(runningTurns.has(id), false);
  const releaseNext = beginPersonalTurn(id, future, () => stops++);
  assert.equal(stops, 2);
  releaseNext();
});
