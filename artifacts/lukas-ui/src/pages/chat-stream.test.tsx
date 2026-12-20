// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * The case Anna saw as "he often does not respond": a deploy, restart or a decommissioned process
 * ends the SSE line SAUBER: no error, no exception, the read simply reports "finished", but the
 * server never sent its final signal. Before that, nothing happened — no text, no message, no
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
function leseLauf(happen: string[]): { text: string; abschluss: boolean; fehler: string | null } {
  let puffer = "";
  let text = "";
  let abschluss = false;
  let fehler: string | null = null;
  let done = false;

  for (const h of happen) {
    if (done) break;
    puffer += h;
    const { zeilen, rest } = takeCompleteLines(puffer);
    puffer = rest;
    for (const zeile of zeilen) {
      const p = parseSseData(zeile);
      if (!p) continue;
      if (p.content) text += String(p.content);
      if (p.error) fehler = String(p.error);
      if (p.done) {
        done = true;
        abschluss = true;
      }
    }
  }
  return { text, abschluss, fehler };
}

const paket = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;

describe("Chat stream: End is not end", () => {
  it("A complete train reports the completion", () => {
    const r = leseLauf([paket({ content: "Hallo" }), paket({ done: true })]);
    expect(r.text).toBe("Hallo");
    expect(r.abschluss).toBe(true);
  });

  /*
   * The real case is, the process dies after the tools before the answer comes. Everything looks
   * normal — only the final signal is missing.
   */
  it("a cut train does NOT report a closure – then it must be asked", () => {
    const r = leseLauf([
      paket({ tool: "browse_page" }),
      paket({ step: { name: "browse_page", ok: true } }),
      // hier stirbt der Server
    ]);
    expect(r.abschluss).toBe(false);
    expect(r.text).toBe("");
    expect(r.fehler).toBeNull();
  });

  it("even if there was already text, but the conclusion is missing", () => {
    const r = leseLauf([paket({ content: "Ich habe angefangen…" })]);
    expect(r.text).toBe("Ich habe angefangen…");
    expect(r.abschluss).toBe(false);
  });

  /*
   * An error from the server is different from silence: the surface shows it instead of asking.
   */
  it("a reported error arrives and is not a conclusion", () => {
    const r = leseLauf([paket({ error: "GitHub API 403" })]);
    expect(r.fehler).toBe("GitHub API 403");
    expect(r.abschluss).toBe(false);
  });

  /*
   * And the old error that led to the buffer logic in the first place: a large packet arrives in
   * multiple network bits, and if you take each bite apart for yourself, you lose the last cut-off
   * line.
   */
  it("A bitched answer is not lost", () => {
    const ganz = paket({ content: "Eine lange Antwort mit Umlauten: äöü" }) + paket({ done: true });
    const mitte = Math.floor(ganz.length / 2);
    const r = leseLauf([ganz.slice(0, mitte), ganz.slice(mitte)]);
    expect(r.text).toBe("Eine lange Antwort mit Umlauten: äöü");
    expect(r.abschluss).toBe(true);
  });

  it("Then ask them about the lack of a sign.", async () => {
    /*
     * The source code, and this is explicitly stated here, is that the alternative would be to
     * replicate a cancelling network stream in jsdom — the effort would be disproportionate, and the
     * result would be a dummy that replicates exactly what it is supposed to check.
     */
    const quelle = await import("node:fs").then((fs) =>
      fs.readFileSync("src/pages/chat.tsx", "utf8"),
    );
    expect(quelle).toMatch(/let abschlussGesehen = false/);
    expect(quelle).toMatch(/abschlussGesehen = true/);
    expect(quelle).toMatch(/if \(!abschlussGesehen && \(!controller\.signal\.aborted \|\| stillstand\)\)/);
    // Haengendeleitung (app in the background, radio hole) is recognized instead of waiting forever.
    expect(quelle).toMatch(/visibilitychange/);
    expect(quelle).toMatch(/stillstand = true/);
    expect(quelle).toMatch(/setWartetAufNachzuegler\(true\)/);

    /*
     * And the distinction itself: the end of the stream must NOT set the ending, and that's where it
     * all depends — if you equate the two, you've canceled the exam without a line turning red.
     */
    const streamEnde = quelle.match(/if \(streamDone\)[^\n]*/)?.[0] ?? "";
    expect(streamEnde).toContain("done = true");
    expect(streamEnde).not.toContain("abschlussGesehen");
  });
});
