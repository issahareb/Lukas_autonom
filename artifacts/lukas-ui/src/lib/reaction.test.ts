// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { reactionTo } from "./reaction";

const cases: Record<string, string[]> = {
  insult: ["Du bist so dumm", "du idiot", "Du blöder Idiot!", "Halt die Fresse", "scheiß Bot", "Bist du blöd?", "Du bist echt nutzlos, Lukas", "you are so stupid", "You're useless", "shut up", "Idiot", "dummer Roboter", "ich hasse dich", "Du bist nicht nett. Du bist ein Arschloch"],
  love: ["Gut gemacht!", "Du bist der Beste", "Perfekt, danke", "Super Arbeit Lukas", "ich liebe dich", "Das hast du gut gemacht. Danke! ❤️", "You're the best", "great job", "Wow, perfekt!", "mega", "das ist perfekt geworden", "Nicht schlimm. Gut gemacht!", "🥰", "Du bist echt süß"],
  thanks: ["Danke", "Danke dir!", "ok, vielen dank", "thanks"],
  apology: ["Sorry", "Tut mir leid", "Entschuldigung, war nicht so gemeint", "sorry, my bad"],
  laugh: ["hahaha", "😂😂", "lol das war gut"],
  sorrow: ["Mir geht es heute nicht gut", "ich bin traurig", "Mein Opa ist gestern gestorben", "I'm so sad"],
  wonder: ["Wow", "krass, das geht?", "oha"],
};
const nothing = [
  "Der Kunde ist ein Idiot", "Dieser dumme Drucker geht nicht", "Er sagte: „Du bist dumm“", "Du bist nicht dumm", "Schreib eine Mail: super Angebot für alle Kunden", "Das ist nicht gut gemacht",
  "Mach es perfekt", "Es wäre super, wenn du das machst", "Kannst du das gut machen?", "Ist das perfekt?", "Such mir die beste Pizzeria", "Du bist für die Angebote zuständig", "Wie heißt das beste Modell?",
  "Super, aber der Preis fehlt", "Schick ihm bitte vielen Dank für die Bestellung und dann noch die Rechnung mit allen Positionen vom letzten Monat dazu", "Was heißt ‚great job‘ auf Deutsch?", "`you are stupid`", "Dieser Müll muss raus", "Trash leeren", "", "Weiter", "Prüf bitte das Angebot",
];

describe("reaction to a message", () => {
  for (const [kind, texts] of Object.entries(cases)) it.each(texts)(`${kind}: %s`, text => expect(reactionTo(text)).toBe(kind));
  it.each(nothing)("no reaction: %s", text => expect(reactionTo(text)).toBeNull());
  it("ignores long texts and code", () => {
    expect(reactionTo("Du bist dumm. " + "x ".repeat(200))).toBeNull();
    expect(reactionTo("```\nyou are stupid\n```\nWas macht das?")).toBeNull();
  });
});
