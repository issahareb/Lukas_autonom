// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { libActionReceiptsMessages as localizedCopy } from "../locales/de";
import { istMisserfolg as failed } from "./tool-result";

// Keep the tool-result wire format stable for callers. Only accept receipts from
// this turn. A server accepting a message cannot attest to final delivery.
export type ToolOutcome = { name: string; ergebnis: string };
type Action =
  "email_send" | "send_sms" | "ruf_an" | "plane_rueckruf" | "delivery";
type Claim = { action: Action; de: RegExp; en: RegExp; description: string };

const claims: Claim[] = [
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
    de: /\bsms\b.{0,100}\b(gesendet|versendet|verschickt|abgeschickt|ist raus)\b/i,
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
      /(?<!\b(?:[A-ZÄÖÜ]|Hr|Fr|Dr|Mr|Mrs|Nr|bzw|ca|St|z\.B)\.)(?<=[.!?])\s+|\n+|;\s+|,\s+(?:but|aber|jedoch)\s+/,
    )
    .map((s) => s.trim())
    .filter(Boolean);
}

function addresses(text: string): string[] {
  return (text.match(/[^\s,;<>()[\]"|@]+@[^\s,;<>()[\]"|@]+/g) ?? []).map(
    (address) => address.replace(/[.!?]+$/, "").toLowerCase(),
  );
}

function matchesRecipient(statement: string, accepted: string): boolean {
  const targets = addresses(statement);
  // A person's name cannot safely be inferred from a mailbox. "an email"
  // is an English article, not the German preposition introducing a recipient.
  if (!targets.length)
    return !/\b(?:to|an(?!\s+e-?mail\b)|emailed)\s+\S/i.test(statement);
  const recipients = new Set(addresses(accepted));
  return targets.every((target) => recipients.has(target));
}

function confirms(
  action: Action,
  statement: string,
  outcome: ToolOutcome,
): boolean {
  if (action === "delivery" || outcome.name !== action) return false;
  const text = outcome.ergebnis.trim();
  if (action === "ruf_an" || action === "plane_rueckruf") {
    try {
      const item = JSON.parse(text);
      if (action === "ruf_an")
        return item?.status === "started" || item?.status === "gestartet";
      return item?.status === "geplant" && Boolean(item.id);
    } catch {
      return false;
    }
  }
  if (!text || failed(text.split(" | Betreff: ", 1)[0]!)) return false;
  if (action === "email_send") {
    const accepted =
      /^E-Mail vom Mailserver akzeptiert\. An: ([^|\r\n]+) \| Betreff: .* \| Message-ID: .+/s.exec(
        text,
      ) ?? /^E-Mail an (\S+) gesendet \(Message-ID [^)]+\)\.?$/.exec(text);
    return !!accepted && matchesRecipient(statement, accepted[1]!);
  }
  const phone = /^SMS an (\+?[0-9]+) ist raus \(/.exec(text);
  if (!phone) return false;
  const numbers: string[] = statement.match(/\+?\d(?:[ ()-]*\d){2,}/g) ?? [];
  return numbers.every((number) => number.replace(/[ ()-]/g, "") === phone[1]);
}

/** A wording guard for common completion claims, not a general fact checker. */
export function unsupportedClaims(
  answer: string,
  outcomes: ToolOutcome[],
): string[] {
  const missing = new Set<string>();
  for (const statement of statements(answer)) {
    if (statement.endsWith("?")) continue;
    for (const claim of claims) {
      const positive =
        (claim.de.test(statement) && !notCompletedDE.test(statement)) ||
        (claim.en.test(statement) && !notCompletedEN.test(statement));
      if (
        positive &&
        !outcomes.some((item) => confirms(claim.action, statement, item))
      ) {
        missing.add(claim.description);
      }
    }
  }
  return [...missing];
}

/** Recheck the rendered answer and any fallback before showing either one. */
export function checkFinalAnswer(
  text: string,
  outcomes: ToolOutcome[],
  draft = "",
): string {
  const missing = unsupportedClaims(text, outcomes);
  if (!missing.length) return text;
  if (draft.trim() && !unsupportedClaims(draft, outcomes).length) return draft;
  if (
    claims.some(
      (claim) => claim.en.test(text) && missing.includes(claim.description),
    )
  ) {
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

export function selectFinalAnswer(pieces: string[], lastRound: string): string {
  const last = lastRound.trim();
  return last.length >= 120 ? last : pieces.join("").trim();
}
