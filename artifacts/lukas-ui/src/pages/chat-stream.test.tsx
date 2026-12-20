// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The case Anna saw as "he often does not respond": a deploy, restart or a decommissioned process
 * ends the SSE line SAUBER: no error, no exception, the read simply reports "finished", but the
 * server never sent its final signal. Before that, nothing chunksed — no text, no message, no
 * demand. The question was in the chat, and it looked like Lukas had ignored it. This is the worst
 * of all answers, because it looks like intention. The distinction that matters is examined here:
 * "line to end" is NOT "response finished".
 */
import { describe, expect, it } from "vitest";
import { parseSseData, takeCompleteLines } from "@/lib/sse";

/**
 * The reading loop from chat.tsx, evaporated to its core: it returns whether the final signal came –
 * and thus whether it has to be requested. Consciously replicating instead of rendering the page:
 * the case is created by the END of a stream, and a cut-off network stream cannot be honestly
 * replicated in jsdom.
 */
function readRun(chunks: string[]): { text: string; abschluss: boolean; fehler: string | null } {
  let buffer = "";
  let text = "";
  let completion = false;
  let errorValue: string | null = null;
  let done = false;

  for (const h of chunks) {
    if (done) break;
    buffer += h;
    const { zeilen: lines, rest } = takeCompleteLines(buffer);
    buffer = rest;
    for (const line of lines) {
      const p = parseSseData(line);
      if (!p) continue;
      if (p.content) text += String(p.content);
      if (p.error) errorValue = String(p.error);
      if (p.done) {
        done = true;
        completion = true;
      }
    }
  }
  return { text, abschluss: completion, fehler: errorValue };
}

const packet = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;

describe("Chat stream completion", () => {
  it("accepts an explicit completion event", () => {
    const r = readRun([packet({ content: "Hallo" }), packet({ done: true })]);
    expect(r.text).toBe("Hallo");
    expect(r.abschluss).toBe(true);
  });

  /*
   * The real case is, the process dies after the tools before the answer comes. Everything looks
   * normal — only the final signal is missing.
   */
  it("detects a stream cut short before completion", () => {
    const r = readRun([
      packet({ tool: "browse_page" }),
      packet({ step: { name: "browse_page", ok: true } }),
      // The server stops here.
    ]);
    expect(r.abschluss).toBe(false);
    expect(r.text).toBe("");
    expect(r.fehler).toBeNull();
  });

  it("even if there was already text, but the conclusion is missing", () => {
    const r = readRun([packet({ content: "Ich habe angefangen…" })]);
    expect(r.text).toBe("Ich habe angefangen…");
    expect(r.abschluss).toBe(false);
  });

  /*
   * An error from the server is different from silence: the surface shows it instead of asking.
   */
  it("a reported error arrives and is not a conclusion", () => {
    const r = readRun([packet({ error: "GitHub API 403" })]);
    expect(r.fehler).toBe("GitHub API 403");
    expect(r.abschluss).toBe(false);
  });

  /*
   * And the old error that led to the buffer logic in the first place: a large packet arrives in
   * multiple network bits, and if you take each bite apart for yourself, you lose the last cut-off
   * line.
   */
  it("preserves a reply split across network chunks", () => {
    const whole = packet({ content: "Eine lange Antwort mit Umlauten: äöü" }) + packet({ done: true });
    const center = Math.floor(whole.length / 2);
    const r = readRun([whole.slice(0, center), whole.slice(center)]);
    expect(r.text).toBe("Eine lange Antwort mit Umlauten: äöü");
    expect(r.abschluss).toBe(true);
  });

  it("checks for a missing completion signal when the stream closes", async () => {
    /*
     * The source code, and this is explicitly stated here, is that the alternative would be to
     * replicate a cancelling network stream in jsdom — the effort would be disproportionate, and the
     * result would be a dummy that replicates exactly what it is supposed to check.
     */
    const source = await import("node:fs").then((fs) =>
      fs.readFileSync("src/pages/chat.tsx", "utf8"),
    );
    expect(source).toMatch(/let completionSeen = false/);
    expect(source).toMatch(/completionSeen = true/);
    expect(source).toMatch(/if \(!completionSeen && \(!controller\.signal\.aborted \|\| standstill\)\)/);
    // Detect a stalled connection when the app returns to the foreground.
    expect(source).toMatch(/visibilitychange/);
    expect(source).toMatch(/standstill = true/);
    expect(source).toMatch(/setPendingOnLateArrival\(true\)/);

    /*
     * And the distinction itself: the end of the stream must NOT set the ending, and that's where it
     * all depends — if you equate the two, you've canceled the exam without a line turning red.
     */
    const streamEnd = source.match(/if \(streamDone\)[^\n]*/)?.[0] ?? "";
    expect(streamEnd).toContain("done = true");
    expect(streamEnd).not.toContain("completionSeen");
  });
});
