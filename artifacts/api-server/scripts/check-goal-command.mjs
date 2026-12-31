// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/** "/ziel", "/goal" and "/agent": what counts as a command and which rhythm is read out of a sentence. */
import assert from "node:assert/strict";
import { agentGuidance, parseAgentCommand, parseGoalCommand, readRhythm } from "../src/lib/goal-command.ts";

const every = minuten => ({ art: "intervall", minuten }), week = (tag, zeit = "09:00") => ({ art: "woechentlich", zeit, tage: [tag] });
const day = (zeit = "09:00") => ({ art: "taeglich", zeit }), work = (zeit = "09:00") => ({ art: "werktags", zeit });
for (const [text, title, plan, agent = null] of [
  ["/ziel Beobachte die Konkurrenz jeden Montag um 9 @konkurrenz", "Beobachte die Konkurrenz", week(1), "konkurrenz"],
  ["/ZIEL @Trader: teste Strategien alle 6 Stunden", "teste Strategien", every(360), "trader"],
  ["/goal Watch competitors every weekday at 8:30.", "Watch competitors.", work("08:30")],
  ["/goal every day at 5pm check mail", "check mail", day("17:00")],
  ["/goal daily 12am tidy up", "tidy up", day("00:00")],
  ["/goal daily 12 pm lunch", "lunch", day("12:00")],
  ["/goal every sunday review", "review", week(7)],
  ["/goal every 2 days water the plants", "water the plants", every(2880)],
  ["/goal hourly prices", "prices", every(60)],
  ["/goal weekly review 9:15", "review 9:15", week(1)],
  ["/ziel täglich, 18 Uhr: Zahlen prüfen", "Zahlen prüfen", day("18:00")],
  ["/ziel jeden Werktag 7.45 Uhr Presseschau", "Presseschau", work("07:45")],
  ["/ziel jede Woche Rückblick", "Rückblick", week(1)],
  ["/ziel stündlich Kurse", "Kurse", every(60)],
  ["/ziel alle 15 Minuten Kurse", "Kurse", every(15)],
  // Numbers that are no time, and rhythms that do not exist, stay part of the goal.
  ["/ziel jeden Tag 3 Beiträge lesen", "3 Beiträge lesen", day()],
  ["/ziel 10 neue Kunden bis März", "10 neue Kunden bis März", null],
  ["/ziel alle 14 Minuten Kurse", "alle 14 Minuten Kurse", null],
  ["/ziel alle 0 Tage Kurse", "alle 0 Tage Kurse", null],
  ["/ziel Bericht jeden Freitag 25 Uhr", "Bericht jeden Freitag 25 Uhr", null],
  ["/ziel Bericht täglich um 9:75", "Bericht täglich um 9:75", null],
  ["/ziel alltäglich wirken", "alltäglich wirken", null],
  ["/ziel Mail an info@firma.de vorbereiten", "Mail an info@firma.de vorbereiten", null],
  ["  /ziel  ", "", null],
]) {
  const command = parseGoalCommand(text);
  assert.deepEqual([command?.title, command?.plan, command?.agent], [title, plan, agent], text);
  assert.equal(command.language, /goal/i.test(text.slice(0, 7)) ? "en" : "de");
}
for (const no of ["/zieler x", "Mein /ziel ist x", "ziel x", "/goals", "", 5, undefined, null]) assert.equal(parseGoalCommand(no), null, String(no));
// Every word is kept here. The short name comes later and never ends inside a word.
assert.equal(parseGoalCommand("/ziel " + "x".repeat(500)).title.length, 500);
assert.deepEqual(readRhythm("a täglich b"), { rest: "a   b", plan: day() });
// Long runs of blanks and marks are read once, not once more from each of them.
assert.equal(parseGoalCommand("/ziel  \t , – Rechnungen \n prüfen \t . ;:– ").title, "Rechnungen prüfen.");
assert.equal(parseGoalCommand("/ziel ,;: ").title, "");
for (const mark of ["\t", ",", " ,", "\t,\t", "jeden\t", "täglich\t"]) {
  const begun = performance.now();
  parseGoalCommand("/ziel x" + mark.repeat(100_000) + "x");
  assert.ok(performance.now() - begun < 1000, JSON.stringify(mark));
}

assert.deepEqual(parseAgentCommand("/agent @Texter Schreib\nzwei Zeilen"), { agent: "texter", task: "Schreib\nzwei Zeilen" });
for (const no of ["/agent texter", "/agent", "agent texter x", "/agenten texter x", 3, undefined]) {
  assert.equal(parseAgentCommand(no), null, String(no));
  assert.equal(agentGuidance(no), "");
}
assert.match(agentGuidance("/agent texter Schreib"), /hinter \/agent[\s\S]*ask_subagent/);
assert.doesNotMatch(agentGuidance("/agent texter Schreib"), /texter/, "His words stay out of the system prompt");
console.log("OK — commands for goals and agents.");
