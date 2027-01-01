// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { followUp } from "@workspace/lukas-core/agent/follow-up";
import { beforeEach, describe, expect, it } from "vitest";
import { dropWaiting, forgetWaiting, holdWaiting, markWaiting, settle, takeBack, wait, waitingFor, type Waiting } from "./message-queue";

const item = (key: string, text: string, state: Waiting["state"], after = 5): Waiting => ({ key, text, after, state });
const said = (id: number, content: string, role = "user") => ({ id, content, role });

describe("waiting messages", () => {
  beforeEach(() => { sessionStorage.clear(); forgetWaiting(); });

  it("survive a reload, each conversation for itself", () => {
    wait(1, " Eins ", 7); wait(2, "Zwei", 0);
    forgetWaiting();
    expect(waitingFor(1)).toEqual([{ key: expect.any(String), text: "Eins", after: 7, state: "waiting" }]);
    dropWaiting(1, waitingFor(1)[0].key);
    expect(sessionStorage.getItem("lukas_waiting_1")).toBeNull();
    expect(waitingFor(2)).toHaveLength(1);
    expect(waitingFor(null)).toEqual([]);
  });

  it("keeps corrections ordered ahead of separate jobs on late delivery", () => {
    for (const text of ["Stopp!", "bitte abbrechen", "Please stop.", "Hör auf"]) expect(followUp(text)).toBe("stop");
    for (const text of ["Nicht senden!", "Korrektur: 9 Uhr", "70 statt 90", "Don't publish", "Only December"])
      expect(followUp(text)).toBe("correct");
    for (const text of ["Danach eine E-Mail", "Wichtig: neuer Auftrag", "Ja", "/goal Stop", "Was heißt Stopp?"])
      expect(followUp(text)).toBe("queue");
    wait(1, "Job A", 3);
    const first = wait(1, "Only December", 3, true);
    markWaiting(1, first.key, "adding");
    wait(1, "Job B", 3);
    wait(1, "Korrektur: November", 3, true);
    takeBack(1, first.key);
    expect(waitingFor(1).map(row => row.text)).toEqual(["Only December", "Korrektur: November", "Job A", "Job B"]);
  });

  it("ignore a damaged store", () => {
    sessionStorage.setItem("lukas_waiting_1", "{");
    sessionStorage.setItem("lukas_waiting_2", JSON.stringify([null, { key: "a", text: "", after: 1, state: "waiting" }, { key: "a", text: "x", after: 1, state: "other" }, { key: "b", text: "gut", after: 1, state: "held" }]));
    expect(waitingFor(1)).toEqual([]);
    expect(waitingFor(2).map(row => row.key)).toEqual(["b"]);
  });

  it("are held after a stop, also the ones already handed over", () => {
    for (const text of ["a", "b", "c"]) wait(1, text, 0);
    const [, b, c] = waitingFor(1);
    markWaiting(1, b.key, "adding"); markWaiting(1, c.key, "sending");
    holdWaiting(1);
    expect(waitingFor(1).map(row => row.state)).toEqual(["held", "sending", "sending"]);
  });

  it("come back only from the running answer, not from their own way out", () => {
    wait(1, "a", 0); wait(1, "b", 0);
    const [a, b] = waitingFor(1);
    markWaiting(1, a.key, "adding"); markWaiting(1, b.key, "sending");
    takeBack(1, a.key); takeBack(1, b.key);
    expect(waitingFor(1).map(row => row.state)).toEqual(["waiting", "sending"]);
  });

  it("leave the list once the server has them, and only then", () => {
    const list = [item("a", "weiter", "adding"), item("b", "weiter", "sending"), item("c", "Neu", "adding"), item("d", "Alt", "sending"), item("e", "Ruht", "held")];
    const messages = [said(4, "Alt"), said(6, " weiter "), said(7, "Neu", "assistant"), said(8, "Ruht")];
    expect(settle(list, messages, false)).toEqual([item("b", "weiter", "sending"), item("c", "Neu", "adding"), item("d", "Alt", "sending"), item("e", "Ruht", "held")]);
    expect(settle(list, messages, true)).toEqual([item("b", "weiter", "held"), item("c", "Neu", "waiting"), item("d", "Alt", "held"), item("e", "Ruht", "held")]);
    const calm = [item("e", "Ruht", "held")];
    expect(settle(calm, messages, true)).toBe(calm);
    const early = [item("c", "Neu", "adding")];
    expect(settle(early, messages, false)).toBe(early);
  });
});
