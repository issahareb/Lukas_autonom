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

const quelle = readFileSync(join(process.cwd(), "src/routes/anthropic.ts"), "utf-8");

let fehler = 0;
const pruefe = (was, bedingung) => {
  if (!bedingung) {
    console.error(`FEHLER: ${was}`);
    fehler++;
  }
};

const pos = (nadel) => quelle.indexOf(nadel);

const flush = pos("res.flushHeaders()");
const heartbeat = pos("heartbeat = setInterval");
const timeout = pos("req.setTimeout(0)");

pruefe("The headers are even sent out", flush > 0);
pruefe("There is a Heartbeat", heartbeat > 0);
pruefe("and Nodes 5-minute alarm clock is off for this route", timeout > 0);

/*
 * The expensive preparations, each one of which can take seconds, and none of them must be in front
 * of the first byte.
 */
for (const arbeit of [
  "await buildSystemPrompt(",
  "await buildAttachmentParts(",
]) {
  const p = pos(arbeit);
  pruefe(`"${arbeit}" kommt im Code vor`, p > 0);
  pruefe(`die Leitung steht VOR "${arbeit}"`, flush > 0 && p > flush);
  pruefe(`der Heartbeat läuft VOR "${arbeit}"`, heartbeat > 0 && p > heartbeat);
}

pruefe("The Heartbeat starts immediately after the headers", heartbeat > flush);
pruefe("And the alarm clock is switched off before that.", timeout > flush && timeout < heartbeat);

/*
 * And the opposite direction: the checks that need a clean error message must be in front of the
 * headers.
 */
pruefe(
  "404 is still in front of the headers",
  pos('res.status(404).json({ error: "Conversation not found" })') < flush,
);
pruefe(
  "The 400 test also",
  pos('res.status(400).json({ error: "content required" })') < flush,
);

if (fehler > 0) process.exit(1);
console.log("OK — Chat start: Conduct and Heartbeat are before any preliminary work.");
