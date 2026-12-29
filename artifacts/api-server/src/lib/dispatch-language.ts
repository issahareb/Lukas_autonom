// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/** Wording selects the evidence to require. These facts never prove an action. */
export type MessageChannel = "email" | "sms";
export type DispatchCue = {
  channel: MessageChannel;
  stage: "submission" | "delivery" | "read";
  english: boolean;
};

const germanSubmission = new Set([
  "gesandt", "gesendet", "versandt", "versendet", "verschickt", "abgeschickt",
  "abgesandt", "abgesendet", "geschickt", "zugeschickt", "zugesandt",
  "weggeschickt", "rausgegangen", "rausgeschickt", "rausgesendet", "rausgesandt",
  "weitergeleitet", "übermittelt", "uebermittelt", "hinausgeschickt",
]);
const englishSubmission = new Set(["sent", "emailed", "dispatched", "forwarded", "texted"]);
const hypothetical = new Set([
  "nicht", "nichts", "nie", "niemals", "kein", "keine", "keinen", "falls", "wenn",
  "ob", "sobald", "soll", "sollte", "sollen", "wird", "werden", "werde", "würde",
  "kann", "könnte", "koennte", "anscheinend", "vermutlich", "eventuell", "möglicherweise", "vielleicht",
  "not", "no", "never", "without", "unless", "if", "will", "would", "can", "may",
  "could", "might", "whether", "should", "once", "cannot", "pending", "possibly",
]);
const routes = new Set(["anbieter", "provider", "mailserver", "server", "gateway", "clicksend"]);
const recipient = new Set([
  "kunde", "kundin", "kunden", "empfänger", "empfängerin", "empfaenger", "empfaengerin",
  "recipient", "customer", "client", "addressee",
]);

// Treat two independently predicated messages separately. A shared
// predicate ("I sent the email and SMS") still needs both receipts.
const channelNoun = /\b(?:sms|kurznachricht|text(?: message)?|e-?mail(?:ed)?|mail|texted)\b/i;
const predicate = /\b(?:ich|wir|hab[e]?|haben|ist|sind|war|wurde|wurden|ging|i|we|was|were|is|has|had|went|did|sent|forwarded|emailed|texted|dispatched)\b/i;
export function separateMessages(part: string): string[] {
  const segments = part.split(/(\s+(?:and|und)\s+)/i);
  if (segments.length === 1) return [part];
  const result: string[] = [];
  let start = 0;
  let mentionsChannel = channelNoun.test(segments[0]);
  let hasPredicate = predicate.test(segments[0]);
  for (let i = 1; i < segments.length; i += 2) {
    const next = segments[i + 1];
    const channel = channelNoun.test(next);
    const verb = predicate.test(next);
    if (mentionsChannel && channel && hasPredicate &&
        (verb || /\b(?:kein[e]?|nicht|noch|not|never|pending)\b/i.test(next))) {
      result.push(segments.slice(start, i).join(""));
      start = i + 1;
      mentionsChannel = false;
      hasPredicate = false;
    }
    mentionsChannel ||= channel;
    hasPredicate ||= verb;
  }
  result.push(segments.slice(start).join(""));
  return result;
}

// Inbound reports, folders and the contents of a message do not prove an
// outgoing send. Require an explicit change of subject, not a keyword alone.
export function aboutAnotherObject(text: string): boolean {
  if (/\b(?:ich|wir|i|we)\b.{0,80}\b(?:sent|emailed|texted|forwarded|verschickt|versandt|gesendet|geschickt)\b/i.test(text) &&
      !/\b(?:geschickt bekommen|(?:i|we) received|(?:we|i) sent (?:the |a )?(?:parcel|package))\b/i.test(text))
    return false;
  return (
    /\b(?:kunde|kundin|absender(?:in)?)\s+hat\s+(?:uns|mir)\b/i.test(text) ||
    /\b(?:eingehende[nr]?|empfangene[nr]?)\s+(?:e-?mail|mail|sms)\b/i.test(text) ||
    /\b(?:wurde|wird) (?:mir|uns) (?:von|vom)\b|\bgeschickt bekommen\b/i.test(text) ||
    /\b(?:customer|client|sender)\s+(?:has |had )?(?:sent|forwarded|emailed|texted)\s+(?:(?:an?|the|their) (?:e-?mail|text message|sms) to )?(?:me|us)\b/i.test(text) ||
    /\b(?:i|we) received (?:an?|the) (?:forwarded )?(?:e-?mail|sms|text message)\b/i.test(text) ||
    /\b(?:incoming|inbound|forwarded) (?:e-?mail|mail|sms)\b.{0,40}\b(?:inbox|from)\b/i.test(text) ||
    /\b(?:in der (?:e-?mail|mail|sms) steht|(?:e-?mail|mail|sms) (?:says|states|reports))\b/i.test(text) ||
    /\b(?:ware|paket|parcel|package)\b.{0,70}\b(?:siehe|in|by|per)\s+(?:(?:the|der|an) )?(?:e-?mail|mail|sms)\b/i.test(text) ||
    /\b(?:ordner gesendet|sent (?:items|(?:e-?mail )?folder)|sent\.\w+|(?:email|sms) template|(?:e-?mail|sms) draft is on its way)\b/i.test(text)
  );
}

export function dispatchCues(statement: string): DispatchCue[] {
  if (statement.endsWith("?")) return [];
  // Do not mistake a mailbox named "sent", "read" or "not" for a verb.
  const text = statement.toLowerCase()
    .replace(/[^\s,;<>()[\]"|]+/g, (word) => word.includes("@") ? " mailbox " : word)
    .replace(/e[-\u2010-\u2015]mail/g, "email")
    .replaceAll("’", "'");
  const words = text.match(/[\p{L}\d]+(?:'[\p{L}]+)?/gu) ?? [];
  const tokens = new Set(words);
  const has = (vocabulary: Set<string>) => words.some((word) => vocabulary.has(word));
  const mail = tokens.has("email") || (tokens.has("mail") && !/\bmail server\b/.test(text)) || tokens.has("emailed") ||
    tokens.has("mailbox") || /\bantwort an\b/.test(text);
  const sms = tokens.has("sms") || tokens.has("kurznachricht") || tokens.has("texted") ||
    /\btext message\b|\bsent (?:you |him |her |them )?a text\b|\btext (?:is on its way|(?:was|has been) sent to \+?\d)/.test(text);
  if (!mail && !sms) return [];
  const result: DispatchCue[] = [];
  let uncertain = false;
  const observedRecipient = has(recipient);
  const observedProvider = has(routes);
  const report = (stage: DispatchCue["stage"], english: boolean) => {
    if (uncertain) return;
    if (mail) result.push({ channel: "email", stage, english });
    if (sms) result.push({ channel: "sms", stage, english });
  };
  for (const [i, word] of words.entries()) {
    if (hypothetical.has(word) || word.endsWith("n't")) uncertain = true;
    const before = words[i - 1];
    const after = words[i + 1];
    if (germanSubmission.has(word)) report("submission", false);
    else if (englishSubmission.has(word) && !(word === "forwarded" && after === "email" && before === "a"))
      report("submission", true);
    else if (["raus", "draußen", "draussen"].includes(word) && (tokens.has("ist") || tokens.has("ging") || tokens.has("schon")))
      report("submission", false);
    else if (word === "ging" && tokens.has("an") && (tokens.has("mailbox") || /\+?\d{4,}/.test(text)))
      report("submission", false);
    else if (word === "unterwegs" && before !== "noch" && (tokens.has("ist") || tokens.has("sind")))
      report("submission", false);
    else if (word === "weg" && before === "dem" && words[i - 2] === "auf")
      report("submission", false);
    else if (["erfolgreich", "abgeschlossen", "erfolgt"].includes(word) && tokens.has("versand")) report("submission", false);
    else if (["angenommen", "akzeptiert", "übergeben", "uebergeben"].includes(word) && observedProvider)
      report("submission", false);
    else if (((word === "accepted" && !/\baccepted (?:the |an? )?(?:order|connection|offer|quote)\b/.test(text)) || word === "handed") && observedProvider) report("submission", true);
    else if ((["went", "gone"].includes(word) && after === "out") ||
      (word === "send" && before === "did") ||
      (word === "way" && before === "its" && words[i - 2] === "on"))
      report("submission", true);

    // Keep an unrelated package, a quoted message, or reading our inbox
    // separate from a delivery or read claim about the recipient.
    if (!mail) continue;
    if (word === "zugestellt" || (word === "bestätigt" && tokens.has("zustellung")) ||
        (["angekommen", "eingegangen"].includes(word) && !/\bbei (?:mir|uns)\b/.test(text)) ||
        (word === "kam" && tokens.has("an") && observedRecipient) ||
        (observedRecipient && ["erhalten", "bekommen", "empfangen", "erreicht"].includes(word)))
      report("delivery", false);
    if (word === "delivered" || word === "arrived" || word === "reached" ||
        (word === "landed" && tokens.has("inbox")) ||
        (word === "confirmed" && tokens.has("delivery")) ||
        (observedRecipient && (word === "received" || word === "got")))
      report("delivery", true);
    if (["gelesen", "geöffnet", "geoeffnet"].includes(word) &&
        (observedRecipient || tokens.has("wurde") || tokens.has("ist")) && !/\bvon (?:mir|uns)\b/.test(text))
      report("read", false);
    if ((word === "read" || word === "opened") &&
        (observedRecipient || ["was", "been", "is", "and"].includes(before)) && !/\bby (?:me|us)\b/.test(text))
      report("read", true);
  }
  return result;
}
