// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
export type SmsStatusQuestion = {
  target: number | "last" | "ask";
  language?: "de" | "en";
};

const german = [
  /^(?:ist|wurde) (?:(?:die|meine) )?(?:(?:letzte|neueste) )?sms(?: #)? (?:schon |bereits )?(?:angekommen|zugestellt|gelesen|versendet|verschickt|gesendet)(?: worden)?$/,
  /^(?:(?:zeige? (?:mir )?|prüfe? |pruefe? |wie ist |was ist )(?:den |der |die )?)?(?:status|zustellstatus|zustellung|zustellbericht|versandstatus) (?:von )?(?:der |die |meiner? )?(?:letzte[nr]? |neueste[nr]? )?sms(?: #)?$/,
  /^sms(?: #)? (?:angekommen|zugestellt|gelesen|versendet|verschickt|gesendet|zustellstatus|zustellung|zustellbericht|versandstatus)$/,
];

const english = [
  /^(?:was|has) (?:(?:the|my) )?(?:last |latest )?sms(?: #)? (?:been )?(?:delivered|read|sent|received|accepted|arrived)$/,
  /^did (?:(?:the|my) )?(?:last |latest )?sms(?: #)? (?:arrive|go through|get delivered)$/,
  /^(?:(?:check|show(?: me)?|what is|what's) )?(?:the )?(?:delivery )?(?:status|receipt) (?:of |for )?(?:my |the )?(?:last |latest )?sms(?: #)?$/,
  /^(?:(?:check|show(?: me)?) )?(?:the |my )?(?:last |latest )?sms(?: #)? (?:sent|delivered|read|received|delivery status|delivery receipt|status)$/,
];

/** Match a whole, single-purpose owner question. No free text, destination
 * matching, confirmation words, combined instructions or approximate IDs. */
export function parseSmsStatusQuestion(task = ""): SmsStatusQuestion | null {
  if (
    typeof task !== "string" ||
    !task ||
    task.length > 180 ||
    /[\u0000-\u001f\u007f\u2028\u2029]/.test(task)
  )
    return null;
  let text = task
    .trim()
    .toLowerCase()
    .replace(/ +/g, " ")
    .replace(/[.?!]+$/, "")
    .trim();
  if (!text.includes("sms")) return null;
  text = text.replace(/^(?:bitte|please) /, "").replace(/ (?:bitte|please)$/, "");
  const match = /(?: *# *| +)(\d+)/.exec(text);
  if (match) text = text.replace(match[0], " #");
  // A literal marker, two selectors or an invalid ID must never fall back to "latest".
  if (text.includes("#") && !match) return null;
  let language: SmsStatusQuestion["language"];
  if (!/^(?:\/sms(?: #)?|sms #|sms(?: #)? status|sms status #|status sms(?: #)?)$/.test(text)) {
    if (german.some((pattern) => pattern.test(text))) language = "de";
    else if (english.some((pattern) => pattern.test(text))) language = "en";
    else return null;
  }
  const last = /\b(?:letzte[nr]?|neueste[nr]?|last|latest)\b/.test(text);
  let target: SmsStatusQuestion["target"] = "ask";
  if (match) {
    const id = Number(match[1]);
    if (!last && Number.isSafeInteger(id) && id > 0 && id <= 2147483647 && String(id) === match[1])
      target = id;
  } else if (last) target = "last";
  return { target, language };
}

/** A cached catalogue or tool discovery must not turn a question or draft
 * back into an offer to dispatch a message. The policy still checks writes. */
export function omitSmsSend(task = ""): boolean {
  if (typeof task !== "string") return false;
  if (parseSmsStatusQuestion(task)) return true;
  if (!/\bsms\b|\btext message\b/i.test(task)) return false;
  const text = task.trim().slice(0, 2000);
  if (
    /\b(?:nicht (?:nochmal |erneut )?(?:senden|schicken|versenden)|(?:sende?|schicke?|versende?) (?:bitte )?keine sms|keine sms (?:senden|schicken|versenden)|(?:do not|don['’]t|never|without) (?:actually )?send(?:ing)?)\b/i.test(
      text,
    )
  )
    return true;
  if (/\b(?:send(?:en?)?|schick(?:en?)?|versend(?:en?)?|verschick(?:en?)?|dispatch|submit)\b/i.test(text))
    return false;
  return (
    /\b(?:entwurf|entwirf|entwerfe|draft|formuliere?|vorlage)\b/i.test(text) ||
    /^(?:(?:was|ist|wurde|wie|did|has|is|how)\b)[^?!.\n]{1,140}\bsms\b[^?!.\n]{0,80}\?$/i.test(text)
  );
}
