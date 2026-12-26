// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check that the chat line is immediately open. occasion: between Anna's request and the first byte
 * were five await — save message, assign attachments, build system prompt (get reminders from the
 * database), load history, even ffmpeg in the case of a video. And all the time, nothing went out:
 * no headers, no signs of life, the browser sat there waiting — and when the net wobbled at that
 * moment, the connection was gone before it was right, and the chat read "Load failed." This is a
 * sequence in the source code, and that's what's recorded here. A test against a running server
 * would need a database, but the order is the whole content of the thing.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const source = readFileSync(join(process.cwd(), "src/routes/anthropic.ts"), "utf-8");

let errorValue = 0;
const check = (was, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${was}`);
    errorValue++;
  }
};

const pos = (needle) => source.indexOf(needle);

const flush = pos("res.flushHeaders()");
const heartbeat = pos("heartbeat = setInterval");
const timeout = pos("req.setTimeout(0)");

check("The headers are even sent out", flush > 0);
check("There is a Heartbeat", heartbeat > 0);
check("and Nodes 5-minute alarm clock is off for this route", timeout > 0);

/*
 * The expensive preparations, each one of which can take seconds, and none of them must be in front
 * of the first byte.
 */
for (const work of [
  "await buildSystemPrompt(",
  "await buildAttachmentParts(",
]) {
  const p = pos(work);
  check(`"${work}" kommt im Code vor`, p > 0);
  check(`die Leitung steht VOR "${work}"`, flush > 0 && p > flush);
  check(`der Heartbeat läuft VOR "${work}"`, heartbeat > 0 && p > heartbeat);
}

check("The Heartbeat starts immediately after the headers", heartbeat > flush);
check("And the alarm clock is switched off before that.", timeout > flush && timeout < heartbeat);

/*
 * And the opposite direction: the checks that need a clean error message must be in front of the
 * headers.
 */
check(
  "404 is still in front of the headers",
  pos('res.status(404).json({ error: "Conversation not found" })') < flush,
);
check(
  "The 400 test also",
  pos('res.status(400).json({ error: "content required" })') < flush,
);

if (errorValue > 0) process.exit(1);
console.log("OK — Chat start: Conduct and Heartbeat are before any preliminary work.");

// Exercise the real stop registry without a provider, server or database.
const { build } = await import("esbuild");
const { outputFiles } = await build({entryPoints:["src/lib/chat-work-state.ts"],bundle:true,format:"esm",platform:"node",write:false});
const work = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));
const { default: assert } = await import("node:assert/strict");
const first = work.beginDashboardTurn(51, "first");
work.stopConversationWork(51, "first");
assert.equal(work.stopWishes.has(51), true);
first();
const second = work.beginDashboardTurn(51, "second");
work.stopConversationWork(51, "first");
assert.equal(work.stopWishes.has(51), false, "late stop must not cancel the next turn");
work.stopConversationWork(51, "second");
assert.equal(work.stopWishes.has(51), true);
second();
work.stopConversationWork(52, "early");
work.beginDashboardTurn(52, "early")();
assert.equal(work.stopWishes.has(52), true, "stop received before admission");
work.beginDashboardTurn(52, "later")();
assert.equal(work.stopWishes.has(52), false);
console.log("PASS isolated, delayed and early stops");
