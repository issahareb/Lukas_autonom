// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import type { Expression } from "./expression";

/** How Lukas' face answers a message. Decided here at once, without a model call. */
export type Reaction = "love" | "thanks" | "insult" | "apology" | "laugh" | "sorrow" | "wonder";

export const reactionFace: Record<Reaction, Expression> = {
  love: "delighted", thanks: "happy", insult: "sad", apology: "happy", laugh: "happy", sorrow: "sad", wonder: "surprised",
};

const insults = "idiot|vollidiot|dumm|dämlich|daemlich|blöd|bloed|bescheuert|behindert|hässlich|haesslich|nutzlos|unfähig|unfaehig|scheiße|scheisse|kacke|müll|muell|schrott|arschloch|arsch|wichser|hurensohn|penner|depp|trottel|versager|spast|loser|opfer|stupid|dumb|useless|worthless|trash|garbage|asshole|moron|bastard|pathetic";
const praise = "der beste|die beste|das beste|beste|toll|super|klasse|genial|großartig|grossartig|spitze|mega|perfekt|wunderbar|fantastisch|stark|süß|suess|süss|cool|lieb|schlau|klug|ein genie|ein schatz|goldwert|gold wert|the best|awesome|amazing|great|brilliant|wonderful|fantastic|perfect|incredible|so smart|a genius";
const between = "(?:(?:echt|wirklich|so|einfach|ja|doch|aber|mal|sowas von|der|die|das|ein|eine|einer|total|richtig|really|so|just|such an?|an?|pretty|absolutely|fucking|verdammt|manchmal|heute) )*";
const he = "(?:du|lukas|you|u|ihr)";
const bot = "(?:bot|ki|roboter|lukas|maschine|ai|robot|machine)";
const test = (pattern: string) => new RegExp(`(?<![\\p{L}\\d])(?:${pattern})(?![\\p{L}\\d])`, "iu");

const insulted = [
  test(`${he} (?:bist|are|r) ${between}(?:${insults})e?[rsn]?`), test(`you're ${between}(?:${insults})`), test(`bist du ${between}(?:${insults})`), test(`are you ${between}(?:${insults})`),
  test(`(?:du|you) (?:${insults})e?[rsn]?`), test(`(?:du|you) (?:\\p{L}+e[rs]? )(?:idiot|depp|trottel|penner|arsch|wichser|moron|asshole|bastard)`),
  test(`(?:${insults}|scheiß|scheiss|fucking|stupid)(?:e|er|es|en)? ${bot}`),
  test("halt (?:die|deine|dein) (?:fresse|klappe|maul|schnauze)|fick dich|verpiss dich|leck mich|shut up|fuck you|screw you|ich hasse dich|i hate you"),
];
const onlyInsult = new RegExp(`^(?:${insults}|scheiß ki|scheiss ki)$`, "iu");
const praised = [
  test(`${he} (?:bist|are|r) ${between}(?:${praise})`), test(`you're ${between}(?:${praise})`), test("du hast (?:das|es) (?:echt |wirklich |so |richtig )?(?:gut|super|toll|klasse|perfekt|stark) gemacht"),
  test("ich (?:liebe|lieb|mag) dich|hab dich lieb|i love you|love you|love it|ich liebe es"), test("(?:sehr |echt |richtig |wirklich )?(?:gut|super|toll|klasse|stark|prima|perfekt|sauber) gemacht|(?:gute|super|tolle|starke|klasse|perfekte|großartige) arbeit|well done|(?:good|great|nice|amazing|excellent) (?:job|work)|good (?:boy|bot)|guter junge|braver? (?:junge|roboter|bot)"),
];
const onlyPraise = /^(?:(?:oh|wow|ja|jaa+|boah|yes|sehr|echt|richtig|einfach|absolut|so|very|that's|das ist|das war|is|ist) )*(?:super|perfekt|genial|mega|klasse|toll|großartig|grossartig|spitze|wunderbar|fantastisch|hammer|top|perfect|awesome|amazing|brilliant|excellent|great|wonderful|sehr gut|very good|sehr schön|geil)(?: (?:danke|dankeschön|danke dir|lukas|thanks|thank you|so|geworden))*$/iu;
const thanked = test("danke|dankeschön|dankeschoen|vielen dank|merci|thanks|thank you|thx");
const apologized = test("sorry|entschuldige?|entschuldigung|tut mir (?:echt |wirklich |so |sehr )?leid|verzeih(?: mir)?|war nicht so gemeint|i apologi[sz]e|my bad|forgive me");
const laughed = /(?<!\p{L})(?:(?:ha|he|hi){2,}h?|lol|rofl|lmao)(?!\p{L})|😂|🤣|😆/iu;
const sorrowful = test("ich bin (?:so |sehr |echt |gerade )*(?:traurig|einsam|verzweifelt|am ende|fertig mit den nerven)|mir geht(?:'?s| es) (?:gerade |heute |echt |sehr |richtig |nicht )*(?:schlecht|mies|gut nicht|dreckig)|mir geht(?:'?s| es) (?:gerade |heute )?(?:nicht|gar nicht) gut|ist (?:gestern |heute |leider )?(?:gestorben|verstorben)|i(?:'m| am) (?:so |very |really )*(?:sad|lonely|heartbroken|depressed)|passed away|i feel (?:so |really )?(?:bad|sad|awful|terrible)");
const amazed = /^(?:wow+|krass|wahnsinn|omg|oh mein gott|unglaublich|wtf|oha|boah|holy shit|no way|unbelievable)\b/iu;
const loving = /❤|🧡|💛|💚|💙|💜|💖|💕|🥰|😍|😘/u;

const negated = test("nicht|kein|keine|nie|niemals|not|never|don't|doesn't|isn't|aren't|wasn't|ohne");
/** Conditions, orders and objections contain the same words without praising anyone. */
const conditional = test("wäre|waere|wär|würde|wuerde|wenn|falls|aber|leider|soll|sollte|mach es|would|if|but|should|make it|unfortunately");

/** Only words meant for him count. Quotes, code, links and longer texts are about something else. */
export function reactionTo(message: string): Reaction | null {
  const text = message.replace(/```[\s\S]*?```|`[^`]*`|https?:\/\/\S+/g, " ").replace(/[„“"»«][^„“”"»«]*[“”"«»]/g, " ").replace(/[’]/g, "'").replace(/\s+/g, " ").trim();
  if (!text || text.length > 280) return null;
  // Judged sentence by sentence: "Nicht schlimm. Gut gemacht!" praises, "Das ist nicht gut gemacht" does not.
  const sentences = text.split(/[.!?;,\n]+|(?:\s[-–]\s)/).map(part => part.trim()).filter(Boolean);
  const plain = (part: string) => !negated.test(part);
  if (sentences.some(part => plain(part) && (insulted.some(rule => rule.test(part)) || onlyInsult.test(part)))) return "insult";
  if (sorrowful.test(text)) return "sorrow";
  const kind = !text.includes("?") && !conditional.test(text);
  if (kind && (loving.test(text) || sentences.some(part => plain(part) && (praised.some(rule => rule.test(part)) || onlyPraise.test(part))))) return "love";
  if (kind && text.length < 80 && apologized.test(text)) return "apology";
  if (laughed.test(text)) return "laugh";
  if (amazed.test(text)) return "wonder";
  if (kind && text.length < 80 && thanked.test(text) && !negated.test(text)) return "thanks";
  return null;
}
