// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * Check the reading of the chat stream against the case where it really failed: a long response that
 * arrives spread over several network bits.
 */
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

const dir = mkdtempSync(join(process.cwd(), ".sse-check-"));
const out = join(dir, "sse.mjs");

await build({
  entryPoints: ["src/lib/sse.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: out,
  logLevel: "silent",
});

const { takeCompleteLines, parseSseData } = await import(`file://${out}`);
rmSync(dir, { recursive: true, force: true });

/** Read a stream just like the chat does. */
function read(happen) {
  let puffer = "";
  const texts = [];
  const tools = [];
  let errorValue = null;
  let doneValue = false;

  for (const h of happen) {
    puffer += h;
    const { zeilen: lines, rest } = takeCompleteLines(puffer);
    puffer = rest;
    for (const line of lines) {
      const p = parseSseData(line);
      if (!p) continue;
      if (p.content) texts.push(String(p.content));
      if (p.tool) tools.push(String(p.tool));
      if (p.error) errorValue = String(p.error);
      if (p.done) doneValue = true;
    }
  }
  return { text: texts.join(""), werkzeuge: tools, fehler: errorValue, fertig: doneValue, offen: puffer };
}

const lang = "Ja, ich habe es analysiert. ".repeat(400);
const frame =
  `data: ${JSON.stringify({ tool: "fetch_url" })}\n\n` +
  `: ping\n\n` +
  `data: ${JSON.stringify({ content: lang })}\n\n` +
  `data: ${JSON.stringify({ done: true })}\n\n`;

/** Cut the finished stream into pieces as the net does. */
function split(text, size) {
  const parts = [];
  for (let i = 0; i < text.length; i += size) parts.push(text.slice(i, i + size));
  return parts;
}

let errorValue = 0;
const check = (name, condition) => {
  if (!condition) {
    console.error(`FEHLER: ${name}`);
    errorValue++;
  }
};

// The real case: the long answer comes in many small pieces.
for (const size of [1, 7, 64, 512, 4096, frame.length]) {
  const r = read(split(frame, size));
  check(`Happen à ${size}: Text vollstaendig`, r.text === lang);
  check(`Happen à ${size}: Werkzeug erkannt`, r.werkzeuge.join() === "fetch_url");
  check(`Happen à ${size}: Abschluss erkannt`, r.fertig === true);
  check(`Happen à ${size}: nichts haengt im Puffer`, r.offen === "");
}

// Signs of life are not allowed to solve anything.
const onlyPing = read([": ping\n\n", ": ping\n\n"]);
check("Signs of Life do not produce text", onlyPing.text === "" && !onlyPing.fertig);

// A mistake must arrive instead of being swallowed.
const withError = read(split(`data: ${JSON.stringify({ error: "Modell weg" })}\n\n`, 5));
check("Mistakes arrive", withError.fehler === "Modell weg");

// A broken line must not pull the rest along.
const broken = read([`data: {kaputt\n\ndata: ${JSON.stringify({ content: "ok" })}\n\n`]);
check("Broken line does not stop the stream", broken.text === "ok");

if (errorValue > 0) process.exit(1);
console.log("OK — Chat stream: all cases correct, even for dismembered packages.");
