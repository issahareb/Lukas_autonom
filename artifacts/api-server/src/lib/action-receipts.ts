// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libActionReceiptsMessages as localizedCopy } from "../locales/de";
import { istMisserfolg as failed } from "./tool-result";
import type { ReceiptBook, Receipt } from "@workspace/lukas-core/agent/effect-receipt";
import { unconfirmedObservation } from "./workspace-evidence";
import { createAnswerReview } from "@workspace/lukas-core/agent/answer-review";

// Keep the tool-result wire format stable for callers. Only accept receipts from
// this turn. A server accepting a message cannot attest to final delivery.
export type ToolOutcome = { name: string; ergebnis: string };
type Action =
  | "email_send"
  | "send_sms"
  | "ruf_an"
  | "plane_rueckruf"
  | "delivery"
  | "read_sms"
  | "cancel_callback"
  | "order"
  | "clickup";
type Claim = { action: Action; de: RegExp; en: RegExp; description: string };

// An acknowledgement, a carrier receipt and reading a message are
// distinct events. Match explicit outbound wording only. Incoming messages,
// drafts, questions and summaries of SMS content are useful without a send.
function alternatives(...phrases: RegExp[]) {
  return new RegExp(phrases.map((phrase) => "(?:" + phrase.source + ")").join("|"), "i");
}

const messageClaims: Claim[] = [
  {
    action: "delivery",
    de: alternatives(
      /\bsms\b(?:\s+an [+\d(][+\d ()/-]{4,36})?\s+(?:ist|sei|war|wurde)\s+(?:[^,;.!?]{0,80}\s)?(?:angekommen|eingegangen)\b/,
      /\bsms\b\s+kam\s+(?:beim? .{1,52}\s)?an\b/,
      /\bsms\b.{0,65}\bhat\s+(?:den |die |deinen |deine |ihren |ihre )?(?:kunden|kundin|empfänger(?:in)?|empfaenger(?:in)?|zielnummer|handy)\s+erreicht\b/,
      /\b(?:empfänger(?:in)?|empfaenger(?:in)?|kunde|kundin)\s+hat\b.{0,42}\bsms\b.{0,32}\b(?:erhalten|bekommen|empfangen)\b/,
      /\b(?:sms[- ]zustellung|zustellung (?:der|einer|deiner|ihrer) sms)\s+(?:(?:ist|wurde|war)\s+)?(?:erfolgreich |bereits )?bestätigt\b/,
    ),
    en: alternatives(
      /\b(?:sms|text message)\b(?:\s+to [+\d(][+\d ()/-]{4,36})?\s+(?:(?:has |had )?(?:already |just |successfully )?)?(?:arrived|reached)\b/,
      /\b(?:recipient|customer|client|addressee)\s+(?:has |had )?(?:already |just |successfully )?(?:received|got)\s+(?:(?:the|your|our|my|this|that)\s+)?(?:sms|text message)\b/,
      /\b(?:sms|text message)\s+(?:(?:has |had )?been |was |is )(?:successfully )?received (?:by|on)\b/,
      /\b(?:(?:sms|text message) delivery|delivery of (?:the |your )?(?:sms|text message))\s+(?:(?:was|is|has been)\s+)?confirmed\b/,
    ),
    description: localizedCopy.claimsMessageDelivered,
  },
  {
    action: "read_sms",
    de: alternatives(
      /\b(?:empfänger(?:in)?|empfaenger(?:in)?|kunde|kundin)\s+hat\b.{0,42}\bsms\b.{0,32}\b(?:gelesen|geöffnet|geoeffnet)\b/,
      /\bsms\b.{0,90}\b(?:wurde|ist|und)\s+(?:(?:vom |von der )?(?:empfänger(?:in)?|empfaenger(?:in)?|kunden|kundin) )?(?:(?:bereits|schon) )?(?:gelesen|geöffnet|geoeffnet)\b/,
    ),
    en: alternatives(
      /\b(?:recipient|customer|client|addressee)\s+(?:has |had )?(?:already |just )?(?:read|opened)\s+(?:(?:the|your|our|my|this|that)\s+)?(?:sms|text message)\b(?!\s+(?:app|draft|template)\b)/,
      /\b(?:sms|text message)\b.{0,80}\b(?:has been|had been|was|is|and)\s+(?:already |just )?(?:read|opened)\b/,
    ),
    description: localizedCopy.claimsSmsRead,
  },
  {
    action: "send_sms",
    de: alternatives(
      /\b(?:clicksend|anbieter|sms-dienst)\s+(?:hat|hatte)\b.{0,30}\bsms\b.{0,65}\b(?:angenommen|akzeptiert)\b/,
      /\bsms\b.{0,54}\b(?:von|vom|durch)\s+(?:den )?(?:clicksend|anbieter|sms-dienst)\s+(?:angenommen|akzeptiert)\b/,
    ),
    en: alternatives(
      /\b(?:clicksend|provider|gateway)\s+(?:has |had )?accepted\s+(?:(?:the|your|our|my|this|that)\s+)?(?:sms|text message)\b/,
      /\b(?:sms|text message)\b.{0,65}\baccepted by (?:the )?(?:clicksend|provider|gateway)\b/,
    ),
    description: localizedCopy.claimsSmsSent,
  },
];

const claims: Claim[] = [
  ...messageClaims,
  {
    action: "order",
    de: /\b(?:(?:(?:ich|wir)\s+(?:hab[e]?|haben)|(?:hab[e]?|haben)\s+(?:ich|wir))\b.{0,150}\b(?:bestellt|gekauft)|bestellung(?:en)?\b.{0,100}\b(?:aufgegeben|ausgelöst|ausgeloest|bestätigt|bestaetigt|abgeschlossen|platziert)|(?:ist|sind|wurde|wurden)\s+(?:jetzt\s+)?(?:bestellt|gekauft)|(?:bestellt|gekauft)\s+(?:habe ich|haben wir))\b/i,
    en: /\b(?:(?:I|we)(?:['’]ve| have)?\s+(?:(?:just|successfully|already)\s+)?(?:ordered|bought|purchased|placed\s+(?:your |the |an? )?order|submitted\s+(?:your |the |an? )?order)|order(?:s)?\b.{0,65}\b(?:placed|confirmed|submitted|completed)|(?:was|were|been)\s+(?:successfully\s+)?(?:ordered|purchased))\b/i,
    description: "eine Bestellung sei bestätigt",
  },
  {
    action: "clickup",
    de: /\b(?:clickup[- ](?:aufgabe|task)|(?:aufgabe|task).{0,40}in clickup)\b.{0,70}\b(?:angelegt|erstellt)\b/i,
    en: /\b(?:created|added)\b.{0,60}\bclickup\b.{0,40}\btask\b|\bclickup\s+task\b.{0,60}\bcreated\b|\bcreated\b.{0,45}\btask in clickup\b/i,
    description: "eine ClickUp-Aufgabe sei erstellt",
  },
  {
    action: "cancel_callback",
    de: /\br(?:ü|ue)ckruf\b.{0,55}\b(?:storniert|abgesagt)\b/i,
    en: /\bcall[- ]?back\b.{0,55}\bcancell?ed\b|\bcancell?ed\b.{0,55}\bcall[- ]?back\b/i,
    description: "ein Rückruf sei abgesagt",
  },
  {
    action: "email_send",
    de: /\b(e-?mail|mail|antwort an)\b.{0,160}\b(gesendet|versendet|verschickt|abgeschickt|rausgegangen|ist raus)\b|\b(gesendet|versendet|verschickt|abgeschickt)\b.{0,40}\b(e-?mail|mail)\b/i,
    en: /\b(?:sent|emailed)\b.{0,100}\b(?:e-?mail|mail)\b|\b(?:e-?mail|mail)\b.{0,160}\b(?:sent|went out)\b|\b(?:I|we)(?:'ve| have)? emailed\b/i,
    description: localizedCopy.claimsEmailHasBeenSent,
  },
  {
    action: "delivery",
    de: /\b(e-?mail|mail|sms)\b.{0,160}\bzugestellt\b/i,
    en: /\b(e-?mail|mail|sms|text message)\b.{0,160}\bdelivered\b|\bdelivered\b.{0,40}\b(e-?mail|mail|sms|text message)\b/i,
    description: localizedCopy.claimsMessageDelivered,
  },
  {
    action: "send_sms",
    de: /\bsms\b.{0,100}\b(gesendet|versendet|versandt|abgesendet|verschickt|abgeschickt|ist raus)\b/i,
    en: /\b(?:sms|text message)\b.{0,100}\bsent\b|\bsent\b.{0,40}\b(?:sms|text message)\b/i,
    description: localizedCopy.claimsSmsSent,
  },
  {
    action: "ruf_an",
    de: /\b(habe|hab|ich)\b.{0,40}\bangerufen\b|\banruf\b.{0,30}\b(gestartet|laeuft|läuft|ist raus|aufgebaut)\b/i,
    en: /\b(?:I|we)(?:'ve| have)? called\b|\b(?:started|placed) (?:a |the )?call\b|\bcall (?:has |was )?started\b/i,
    description: localizedCopy.claimsCallWasMade,
  },
  {
    action: "plane_rueckruf",
    de: /\br(ü|ue)ckruf\b.{0,40}\b(eingeplant|geplant|eingetragen|angelegt)\b/i,
    en: /\bcall[- ]?back\b.{0,40}\bscheduled\b|\bscheduled\b.{0,40}\bcall[- ]?back\b/i,
    description: localizedCopy.claimsRecallPlanned,
  },
];

const notCompletedDE =
  /\b(nicht|nichts|kein|keine|sobald|wenn|falls|wird|werden|werde|soll|sollen|kann|k(ö|oe)nnte|m(ö|oe)chtest|willst|freigeben|freigibst)\b/i;
const notCompletedEN =
  /\b(not|never|no|if|unless|will|would|could|should|once|pending|cannot|can['’]t|isn['’]t|hasn['’]t|haven['’]t|wasn['’]t|didn['’]t)\b/i;

function statements(text: string): string[] {
  // Do not split honorifics, initials or addresses. Keep negations local.
  return text
    .split(
      /(?<!\b(?:[A-ZÄÖÜ]|Hr|Fr|Dr|Mr|Mrs|Nr|bzw|ca|St|z\.B)\.)(?<=[.!?])\s+|\n{2,}|;\s+|,\s+(?:but|aber|jedoch)\s+/,
    )
    .map((s) => s.trim())
    .filter(Boolean);
}

function addresses(text: string): string[] {
  return (text.match(/[^\s,;<>()[\]"|@]+@[^\s,;<>()[\]"|@]+/g) ?? []).map((address) =>
    address.replace(/[.!?]+$/, "").toLowerCase(),
  );
}

function matchesRecipient(statement: string, accepted: string): boolean {
  const targets = addresses(statement);
  // A person's name cannot safely be inferred from a mailbox. "an email"
  // is an English article, not the German preposition introducing a recipient.
  if (!targets.length) return !/\b(?:to|an(?!\s+e-?mail\b)|emailed)\s+\S/i.test(statement);
  const recipients = new Set(addresses(accepted));
  return targets.every((target) => recipients.has(target));
}

function confirms(action: Action, statement: string, outcome: ToolOutcome): boolean {
  if (
    action === "delivery" ||
    action === "read_sms" ||
    action === "clickup" ||
    action === "order" ||
    action === "cancel_callback" ||
    outcome.name !== action
  )
    return false;
  const text = outcome.ergebnis.trim();
  if (action === "ruf_an" || action === "plane_rueckruf") {
    try {
      const item = JSON.parse(text);
      if (action === "ruf_an") return item?.status === "started" || item?.status === "gestartet";
      return item?.status === "geplant" && Boolean(item.id);
    } catch {
      return false;
    }
  }
  if (!text || failed(text.split(" | Betreff: ", 1)[0]!)) return false;
  if (action === "email_send") {
    const accepted =
      /^E-Mail vom Mailserver akzeptiert\. An: ([^|\r\n]+) \| Betreff: .* \| Message-ID: .+/s.exec(text) ??
      /^E-Mail an (\S+) gesendet \(Message-ID [^)]+\)\.?$/.exec(text);
    return !!accepted && matchesRecipient(statement, accepted[1]!);
  }
  const phone = /^SMS an (\+?[0-9]+) ist raus \(/.exec(text);
  if (!phone) return false;
  return smsNumbers(statement).every((number) => number.replace(/[ ()./-]/g, "") === phone[1]);
}

// Use the separators accepted by the SMS adapter, including slashes and
// dots. Its parenthesized segment count and price are not another phone.
function smsNumbers(statement: string): string[] {
  return (
    statement
      .replace(/\(\d{1,3} segment(?:e|s)?, \d{1,8}(?:\.\d{1,18})?\)/gi, "")
      .match(/\+?\d(?:[ ()./-]*\d){2,}/g) ?? []
  );
}

function smsMatches(statement: string, destination: string) {
  const digits = (s: string) => s.replace(/\D/g, "").replace(/^00/, "");
  return smsNumbers(statement).every((number) => digits(number) === digits(destination));
}

function phoneMatches(statement: string, destination: string) {
  const numbers = statement.match(/\+?\d(?:[ ()-]*\d){5,}/g) ?? [];
  const digits = (s: string) => s.replace(/\D/g, "").replace(/^00/, "");
  return numbers.every((n) => digits(n) === digits(destination));
}

function minorScale(currency: string) {
  return (
    new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2
  );
}
const spokenCount = new Map<string, number>();
for (const sequence of [
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty",
  "null eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn zwanzig",
])
  sequence.split(" ").forEach((word, index) => spokenCount.set(word, index));
for (const [value, words] of [
  [12, "dozen dutzend zwoelf"],
  [30, "thirty dreißig"],
  [40, "forty vierzig"],
  [50, "fifty fünfzig"],
  [100, "hundred hundert"],
] as const)
  for (const word of words.split(" ")) spokenCount.set(word, value);

function matchingOrder(text: string, item: Extract<Receipt, { kind: "order" }>) {
  if (item.status !== "applied") return false;
  const spoken: Record<string, string[]> = {
    bottle: ["bottle", "bottles", "flasche", "flaschen"],
    case: ["case", "cases", "kiste", "kisten"],
    box: ["box", "boxes", "karton", "kartons"],
    piece: ["item", "items", "piece", "pieces", "pcs", "stück", "stueck"],
    kg: ["kg", "kilogram", "kilograms", "kilogramm", "kilo"],
    g: ["g", "gram", "grams", "gramm"],
    liter: ["l", "liter", "liters", "litre", "litres"],
    pack: ["pack", "packs", "packung", "packungen"],
  };
  const canonical = (word: string) =>
    Object.entries(spoken).find(([, aliases]) => aliases.includes(word.toLowerCase()))?.[0];
  for (const [, word] of text.matchAll(/\b(?:\d+|[a-zäöüß]+)\s+([a-zäöüß]+)\b/gi)) {
    const unit = canonical(word);
    if (unit && unit !== (canonical(item.unit) ?? item.unit.toLowerCase())) return false;
  }
  for (const word of text.toLowerCase().match(/\p{L}+/gu) ?? []) {
    const count = spokenCount.get(word);
    if (count !== undefined && count !== item.quantity) return false;
  }
  const sku = /\bSKU\s*[:#-]?\s*([\w.-]+)/i.exec(text)?.[1]?.replace(/\.$/, "");
  if (sku && sku !== item.sku) return false;
  const currency: Record<string, string> = { "€": "EUR", "£": "GBP", $: "USD" };
  const words = /\b(?:EUR|USD|GBP|CAD|JPY|CHF|AUD|CNY|INR|NZD)\b|[€£$]/gi;
  const units: string[] = text.match(words) ?? [];
  if (units.some((v) => (currency[v] ?? v.toUpperCase()) !== item.currency)) return false;
  let valid = true;
  const noPrice = text.replace(
    /(?:(?:\b[A-Z]{3}\b|[€£$])\s*(\d+(?:[.,]\d{1,3})?)|(\d+(?:[.,]\d{1,3})?)\s*(?:\b[A-Z]{3}\b|[€£$]))/g,
    (_, before, after) => {
      const amount = String(before ?? after).replace(",", ".");
      const digits = minorScale(item.currency);
      if (
        (amount.split(".")[1]?.length ?? 0) > digits ||
        Math.round(Number(amount) * 10 ** digits) !== item.amountMinor
      )
        valid = false;
      return "";
    },
  );
  const quantities: string[] = noPrice.match(/\b\d+(?:[.,]\d+)?\b/g) ?? [];
  return valid && quantities.every((n) => Number(n.replace(",", ".")) === item.quantity);
}

function proven(action: Action, statement: string, book: ReceiptBook) {
  const candidates = book.current().filter((item) => {
    switch (action) {
      case "order":
        return item.kind === "order" && matchingOrder(statement, item);
      case "clickup":
        return item.kind === "clickup" && item.status === "applied";
      case "email_send":
        return (
          item.kind === "email" &&
          ["accepted", "delivered"].includes(item.status) &&
          matchesRecipient(statement, item.destination)
        );
      case "read_sms":
        // Even a confirmed handset delivery carries no read evidence.
        return false;
      case "delivery":
        return (
          item.status === "delivered" &&
          (/\b(?:sms|text message)\b/i.test(statement)
            ? item.kind === "sms" && smsMatches(statement, item.destination)
            : item.kind === "email" && matchesRecipient(statement, item.destination))
        );
      case "send_sms":
        return (
          item.kind === "sms" &&
          ["accepted", "delivered"].includes(item.status) &&
          smsMatches(statement, item.destination)
        );
      case "ruf_an":
        return item.kind === "call" && item.status === "started" && phoneMatches(statement, item.destination);
      case "plane_rueckruf":
        return (
          item.kind === "callback" && item.status === "scheduled" && phoneMatches(statement, item.destination)
        );
      case "cancel_callback":
        return item.kind === "callback" && item.status === "cancelled";
    }
  });
  return candidates.length === 1 ? candidates[0] : undefined;
}

function normalized(statement: string) {
  return statement
    .normalize("NFKC")
    .replace(/[*`\u200B-\u200D\uFEFF]|__|~~/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function asserts(claim: Claim, statement: string) {
  if (statement.endsWith("?")) return false;
  if (
    claim.action === "order" &&
    /\bordered\b.{0,75}\b(?:alphabetically|numerically|chronologically|by (?:date|name|size|time)|ascending|descending|from easiest to hardest)\b/i.test(
      statement,
    )
  )
    return false;
  const positive = (pattern: RegExp, negative: RegExp) => {
    const match = pattern.exec(statement);
    if (!match) return false;
    const clause = statement.slice(0, match.index + match[0].length);
    if (claim.action === "delivery" || messageClaims.includes(claim)) {
      if (/\b(?:sollte|dürfte|vermutlich|ob|might|may|whether|possibly)\b/i.test(clause)) return false;
      if (
        /\b(?:sms|text message)\b.{0,42}\b(?:bei mir angekommen|arrived in my inbox|(?:read|opened) by me)\b/i.test(
          statement,
        )
      )
        return false;
    }
    return !negative.test(clause);
  };
  return positive(claim.de, notCompletedDE) || positive(claim.en, notCompletedEN);
}

// Carry only a verified SMS destination, and only across neighboring
// sentences in one answer. A fresh stream or a change of topic clears it.
// The expanded subject is used for checking only.
type SmsContext = { destination?: string };
function withSmsSubject(statement: string, previous?: string): string {
  if (!previous || statement.endsWith("?") || /\b(?:sms|text message|e-?mail)\b/i.test(statement))
    return statement;
  const expanded = statement
    .replace(/^sie (?=(?:ist|wurde|war|kam|hat)\b)/i, "Die SMS ")
    .replace(/^die zustellung (?=(?:ist|wurde|war|bestätigt)\b)/i, "Die SMS-Zustellung ")
    .replace(/^(?:(?:der|die) (?:empfänger(?:in)?|kunde|kundin)|er|sie) hat sie\b/i, "Der Empfänger hat die SMS")
    .replace(/^it (?=(?:has|was|is|reached|arrived)\b)/i, "The SMS ")
    .replace(/^(?:the )?delivery (?=(?:was|is|has|confirmed)\b)/i, "SMS delivery ")
    .replace(
      /^(?:the (?:customer|recipient|client)|he|she) ((?:has )?(?:received|got|read|opened)) it\b/i,
      "The recipient $1 the SMS",
    );
  return expanded === statement ? statement : expanded + " " + previous;
}

function* reviewedStatements(text: string, book: ReceiptBook | undefined, context: SmsContext) {
  for (const raw of statements(text)) {
    const statement = withSmsSubject(normalized(raw), context.destination);
    context.destination = undefined;
    const matches = claims.filter((claim) => asserts(claim, statement));
    if (
      book &&
      /\b(?:sms|text message)\b/i.test(statement) &&
      matches.some(({ action }) => action === "send_sms" || action === "delivery")
    ) {
      context.destination = proven("send_sms", statement, book)?.destination;
    }
    yield { raw, statement, matches };
  }
}

// Replace high-impact claims by facts from the adapter. Keep unrelated text
// intact. Never interpolate a model-provided order description or link.
function render(text: string, book?: ReceiptBook, context: SmsContext = {}) {
  if (!book) return text;
  let output = text;
  for (const { raw: sentence, statement, matches } of reviewedStatements(text, book, context)) {
    const verified: string[] = [];
    for (const claim of matches) {
      const item = proven(claim.action, statement, book);
      if (!item) continue;
      const en = claim.en.test(statement);
      switch (item.kind) {
        case "order": {
          const digits = minorScale(item.currency);
          const amount = (item.amountMinor / 10 ** digits).toFixed(digits);
          verified.push(
            (en ? "Order confirmed" : "Bestellung bestätigt") +
              " · " +
              item.destination +
              " · " +
              item.quantity +
              " × " +
              item.sku +
              " (" +
              item.unit +
              ") · " +
              amount +
              " " +
              item.currency +
              " · " +
              item.reference +
              ".",
          );
          break;
        }
        case "email":
        case "sms": {
          const label = item.kind === "email" ? (en ? "Email" : "E-Mail") : "SMS";
          const state =
            item.status === "delivered"
              ? en
                ? " delivered"
                : " zugestellt"
              : en
                ? " accepted by provider"
                : " vom Anbieter angenommen";
          verified.push(label + state + " · " + item.destination + ".");
          break;
        }
        case "call":
          verified.push((en ? "Call initiated" : "Anruf gestartet") + " · " + item.destination + ".");
          break;
        case "callback":
          verified.push(
            item.status === "cancelled"
              ? en
                ? "Callback cancelled."
                : "Rückruf storniert."
              : (en ? "Callback scheduled" : "Rückruf eingeplant") +
                  " · " +
                  item.destination +
                  " · " +
                  item.due +
                  ".",
          );
          break;
        case "clickup":
          verified.push((en ? "ClickUp task created" : "ClickUp-Aufgabe erstellt") + " · " + item.reference + ".");
          break;
      }
    }
    if (verified.length) output = output.replace(sentence, () => [...new Set(verified)].join(" "));
  }
  return output;
}

/** A wording guard for common completion claims, not a general fact checker. */
export function unsupportedClaims(answer: string, outcomes: ToolOutcome[], book?: ReceiptBook): string[] {
  return missingClaims(answer, outcomes, book, {});
}

function missingClaims(
  answer: string,
  outcomes: ToolOutcome[],
  book: ReceiptBook | undefined,
  context: SmsContext,
) {
  const missing = new Set<string>();
  if (unconfirmedObservation(answer)) missing.add("Unconfirmed file observation, excerpt or coordinates.");
  for (const { statement, matches } of reviewedStatements(answer, book, context)) {
    for (const claim of matches) {
      if (
        book
          ? !proven(claim.action, statement, book)
          : !outcomes.some((item) => confirms(claim.action, statement, item))
      ) {
        missing.add(claim.description);
      }
    }
  }
  return [...missing];
}

/** Recheck the rendered answer and any fallback before showing either one. */
export function checkFinalAnswer(text: string, outcomes: ToolOutcome[], draft = "", book?: ReceiptBook): string {
  const missing = unsupportedClaims(text, outcomes, book);
  if (!missing.length) return render(text, book);
  if (draft.trim() && !unsupportedClaims(draft, outcomes, book).length) return render(draft, book);
  if (unconfirmedObservation(text)) return "I could not verify the file reference, excerpt or image coordinates.";
  if (claims.some((claim) => claim.en.test(normalized(text)) && missing.includes(claim.description))) {
    return "I could not verify the reported action. Please check its status before trying again.";
  }
  return (
    localizedCopy.checkFinalAnswerAmMissingProofThat +
    missing
      .map((claim) => claim.replace(localizedCopy.reportedSpeech, " ") + localizedCopy.joinCheckFinalWas)
      .join(localizedCopy.checkFinalAnswer) +
    localizedCopy.checkFinalAnswerPleaseCheckStatusBeforeRepetition
  );
}

export function correctionHint(missing: string[]): string {
  return (
    localizedCopy.correctionHintTestBeforeSendingAnswerSays(`${missing.join(localizedCopy.conjunction)}`) +
    localizedCopy.correctionHintToolResultsMoveNotProve +
    localizedCopy.correctionHintCorrectAnswerDescribeWhatOpen
  );
}

/** A correction is a read-only wording attempt. The caller must enforce
 * the normal turn budget and reserve each actual provider attempt. */
export function receiptCorrection(outcomes: ToolOutcome[], book: ReceiptBook) {
  const missingFor = (text: string) => unsupportedClaims(text, outcomes, book);
  const review = createAnswerReview(missingFor, () => 1);
  let lastUnverified = "";
  let requested = 0;
  const tools: [] = [];
  function observe(text: string, timeRemaining: boolean, extraFunded: boolean) {
    const missing = missingFor(text);
    if (missing.length) lastUnverified = text;
    review.observe(text);
    const result = review.result();
    if (result.status === "accepted" && !missingFor(result.text).length) return result;
    if (missing.length && review.takeAttempt(timeRemaining && (!requested || extraFunded))) {
      requested++;
      return { status: "correct" as const, missing, tools };
    }
    return {
      status: "incomplete" as const,
      text: checkFinalAnswer(lastUnverified, outcomes, "", book),
    };
  }
  return { observe, tools, attempts: () => requested };
}

export function selectFinalAnswer(pieces: string[], lastRound: string): string {
  const last = lastRound.trim();
  return last.length >= 120 ? last : pieces.join("").trim();
}

/** Unfinished model deltas may split "I sent" from the actual destination.
 * Release complete checked sentences. After an unsupported claim, wait for
 * the independent final answer or the next explicit stream reset. */
export function createVerifiedStream(book: ReceiptBook, send: (text: string) => void) {
  let pending = "",
    blocked = false;
  const context: SmsContext = {};
  return {
    reset() {
      context.destination = undefined;
      pending = "";
      blocked = false;
    },
    append(text: string) {
      if (blocked) return;
      pending += text;
      if (pending.length > 32_768) {
        blocked = true;
        pending = "";
        return;
      }
      if (!/[.!?\s]/.test(text)) return;
      const boundary = /[.!?](?<!\b(?:[A-ZÄÖÜ]|Hr|Fr|Dr|Mr|Mrs|Nr|bzw|ca|St|z\.B)\.)\s+/g;
      let end = 0;
      for (const token of pending.matchAll(boundary)) end = token.index! + token[0].length;
      if (!end) return;
      const part = pending.slice(0, end);
      pending = pending.slice(end);
      if (missingClaims(part, [], book, { ...context }).length) {
        blocked = true;
        return;
      }
      send(render(part, book, context));
    },
  };
}
